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
export default function usePhotoUploads({ onUploaded, purpose = 'listing' } = {}) {
  const [items, setItems] = useState([]);
  const itemsRef = useRef([]);
  const activeRef = useRef(0);
  const onUploadedRef = useRef(onUploaded);
  const mountedRef = useRef(true);
  onUploadedRef.current = onUploaded;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      itemsRef.current.forEach((it) => it.previewUrl && URL.revokeObjectURL(it.previewUrl));
    };
  }, []);

  const patch = useCallback((id, changes) => {
    itemsRef.current = itemsRef.current.map((it) => (it.id === id ? { ...it, ...changes } : it));
    if (mountedRef.current) setItems(itemsRef.current);
  }, []);

  const pump = useCallback(() => {
    while (activeRef.current < CONCURRENCY) {
      const next = itemsRef.current.find((it) => it.status === 'queued');
      if (!next) return;
      activeRef.current += 1;
      patch(next.id, { status: 'compressing', progress: 0, error: '' });
      (async () => {
        try {
          let ready = next.compressedFile;
          if (!ready) {
            const out = await compressImage(next.file);
            ready = out.file;
            patch(next.id, { compressedFile: ready, finalSize: out.finalSize, compressed: out.compressed });
          }
          patch(next.id, { status: 'uploading', progress: 0.02 });
          const form = new FormData();
          form.append('images', ready, ready.name || 'photo.jpg');
          const res = await API.post(`/upload?purpose=${purpose}`, form, {
            headers: { 'Content-Type': 'multipart/form-data' },
            timeout: 90000,
            onUploadProgress: (e) => {
              if (e.total) patch(next.id, { progress: Math.min(0.98, e.loaded / e.total) });
            },
          });
          const image = res.data?.images?.[0];
          if (!res.data?.success || !image?.url) throw new Error('No photo came back');
          patch(next.id, { status: 'done', progress: 1, image });
          onUploadedRef.current?.(image, itemsRef.current.find((it) => it.id === next.id));
        } catch (err) {
          const status = err?.response?.status;
          const message =
            status === 429
              ? 'Too many uploads. Wait a minute, then retry.'
              : err?.response?.data?.message || (err?.code === 'ECONNABORTED' || !err?.response ? 'No network' : 'Upload failed');
          patch(next.id, { status: 'failed', error: message });
        } finally {
          activeRef.current -= 1;
          pump();
        }
      })();
    }
  }, [patch, purpose]);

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
      setItems(itemsRef.current);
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
    const it = itemsRef.current.find((x) => x.id === id);
    if (it?.previewUrl) URL.revokeObjectURL(it.previewUrl);
    itemsRef.current = itemsRef.current.filter((x) => x.id !== id);
    setItems(itemsRef.current);
  }, []);

  const update = useCallback((id, changes) => patch(id, changes), [patch]);

  const clearDone = useCallback(() => {
    itemsRef.current
      .filter((x) => x.status === 'done')
      .forEach((x) => x.previewUrl && URL.revokeObjectURL(x.previewUrl));
    itemsRef.current = itemsRef.current.filter((x) => x.status !== 'done');
    setItems(itemsRef.current);
  }, []);

  const busy = items.some((x) => ['queued', 'compressing', 'uploading'].includes(x.status));
  const failedCount = items.filter((x) => x.status === 'failed').length;

  return { items, addFiles, retry, retryAll, remove, update, clearDone, busy, failedCount };
}
