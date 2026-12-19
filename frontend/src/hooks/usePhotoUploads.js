import { useCallback, useEffect, useRef, useState } from 'react';
import API from '../services/api';
import { compressImage } from '../utils/imageCompress';

const CONCURRENCY = 2;
let seq = 0;

/**
 * G19: compress in the browser, then upload each photo on its own request so one failure on a
 * patchy network never wipes the rest. Exposes per-photo progress and a 1-tap retry.
 *
 * onUploaded(image, item) runs once per successful photo, in the order photos finish.
 */
const EXT_BY_MIME = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/heic': 'heic',
  'image/heif': 'heif',
  'image/avif': 'avif',
  'image/gif': 'gif',
};

const ensureImageFilename = (name, mimeType) => {
  const raw = String(name || 'photo').trim() || 'photo';
  if (/\.(jpe?g|png|webp|heic|heif|avif|gif)$/i.test(raw)) return raw;
  const ext = EXT_BY_MIME[String(mimeType || '').toLowerCase()] || 'jpg';
  const base = raw.replace(/\.[^.]+$/, '') || 'photo';
  return `${base}.${ext}`;
};

const isAbortError = (err) =>
  err?.name === 'CanceledError' || err?.code === 'ERR_CANCELED' || err?.name === 'AbortError';

export default function usePhotoUploads({ onUploaded, purpose = 'listing' } = {}) {
  const [items, setItems] = useState([]);
  const itemsRef = useRef([]);
  const activeRef = useRef(0);
  const controllersRef = useRef(new Map());
  const onUploadedRef = useRef(onUploaded);
  const mountedRef = useRef(true);
  onUploadedRef.current = onUploaded;

  useEffect(() => {
    mountedRef.current = true;
    const controllers = controllersRef.current;
    return () => {
      mountedRef.current = false;
      controllers.forEach((ctrl) => {
        try {
          ctrl.abort();
        } catch {
          // ignore
        }
      });
      controllers.clear();
      itemsRef.current.forEach((it) => it.previewUrl && URL.revokeObjectURL(it.previewUrl));
    };
  }, []);

  const patch = useCallback((id, changes) => {
    let found = false;
    itemsRef.current = itemsRef.current.map((it) => {
      if (it.id === id) {
        found = true;
        return { ...it, ...changes };
      }
      return it;
    });
    if (found && mountedRef.current) setItems(itemsRef.current);
  }, []);

  const isAlive = useCallback((id) => mountedRef.current && itemsRef.current.some((it) => it.id === id), []);

  const pump = useCallback(() => {
    if (!mountedRef.current) return;
    while (activeRef.current < CONCURRENCY) {
      if (!mountedRef.current) return;
      const next = itemsRef.current.find((it) => it.status === 'queued');
      if (!next) return;
      activeRef.current += 1;
      const controller = new AbortController();
      controllersRef.current.set(next.id, controller);
      patch(next.id, { status: 'compressing', progress: 0, error: '' });
      (async () => {
        try {
          let ready = next.compressedFile;
          if (!ready) {
            const out = await compressImage(next.file);
            if (!isAlive(next.id) || controller.signal.aborted) return;
            ready = out.file;
            patch(next.id, { compressedFile: ready, finalSize: out.finalSize, compressed: out.compressed });
          }
          if (!isAlive(next.id) || controller.signal.aborted) return;
          patch(next.id, { status: 'uploading', progress: 0.02 });
          const form = new FormData();
          form.append('images', ready, ensureImageFilename(ready.name, ready.type));
          const res = await API.post(`/upload?purpose=${purpose}`, form, {
            headers: { 'Content-Type': 'multipart/form-data' },
            timeout: 90000,
            signal: controller.signal,
            onUploadProgress: (e) => {
              if (e.total && isAlive(next.id)) {
                patch(next.id, { progress: Math.min(0.98, e.loaded / e.total) });
              }
            },
          });
          if (!isAlive(next.id) || controller.signal.aborted) return;
          const image = res.data?.images?.[0];
          if (!res.data?.success || !image?.url) throw new Error('No photo came back');
          patch(next.id, { status: 'done', progress: 1, image });
          const currentItem = itemsRef.current.find((it) => it.id === next.id);
          if (mountedRef.current && currentItem) {
            onUploadedRef.current?.(image, currentItem);
          }
        } catch (err) {
          if (isAbortError(err) || controller.signal.aborted || !isAlive(next.id)) return;
          const status = err?.response?.status;
          const message =
            status === 429
              ? 'Too many uploads. Wait a minute, then retry.'
              : err?.response?.data?.message || (err?.code === 'ECONNABORTED' || !err?.response ? 'No network' : 'Upload failed');
          patch(next.id, { status: 'failed', error: message });
        } finally {
          controllersRef.current.delete(next.id);
          activeRef.current = Math.max(0, activeRef.current - 1);
          if (mountedRef.current) pump();
        }
      })();
    }
  }, [isAlive, patch, purpose]);

  const addFiles = useCallback(
    (fileList, meta = {}) => {
      const files = Array.from(fileList || []).filter((f) => f && (/^image\//.test(f.type || '') || /\.(heic|heif)$/i.test(f.name || '')));
      const created = files.map((file) => ({
        id: `up_${Date.now()}_${(seq += 1)}`,
        file,
        previewUrl: URL.createObjectURL(file),
        status: 'queued',
        progress: 0,
        originalSize: file.size,
        finalSize: null,
        compressed: false,
        error: '',
        image: null,
        ...meta,
      }));
      itemsRef.current = [...itemsRef.current, ...created];
      if (mountedRef.current) setItems(itemsRef.current);
      pump();
      return created;
    },
    [pump]
  );

  const retry = useCallback(
    (id) => {
      const it = itemsRef.current.find((x) => x.id === id);
      if (!it || it.status !== 'failed') return;
      patch(id, { status: 'queued', error: '', progress: 0 });
      pump();
    },
    [patch, pump]
  );

  const retryAll = useCallback(() => {
    itemsRef.current
      .filter((x) => x.status === 'failed')
      .forEach((x) => patch(x.id, { status: 'queued', error: '', progress: 0 }));
    pump();
  }, [patch, pump]);

  const remove = useCallback((id) => {
    const ctrl = controllersRef.current.get(id);
    if (ctrl) {
      controllersRef.current.delete(id);
      try {
        ctrl.abort();
      } catch {
        // ignore
      }
    }
    const it = itemsRef.current.find((x) => x.id === id);
    if (it?.previewUrl) URL.revokeObjectURL(it.previewUrl);
    itemsRef.current = itemsRef.current.filter((x) => x.id !== id);
    if (mountedRef.current) setItems(itemsRef.current);
  }, []);

  const update = useCallback((id, changes) => patch(id, changes), [patch]);

  const clearDone = useCallback(() => {
    itemsRef.current
      .filter((x) => x.status === 'done')
      .forEach((x) => x.previewUrl && URL.revokeObjectURL(x.previewUrl));
    itemsRef.current = itemsRef.current.filter((x) => x.status !== 'done');
    if (mountedRef.current) setItems(itemsRef.current);
  }, []);

  const busy = items.some((x) => ['queued', 'compressing', 'uploading'].includes(x.status));
  const failedCount = items.filter((x) => x.status === 'failed').length;

  return { items, addFiles, retry, retryAll, remove, update, clearDone, busy, failedCount };
}
