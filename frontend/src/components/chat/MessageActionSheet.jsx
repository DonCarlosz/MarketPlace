import React from 'react';
import ResponsiveSheet from '../ResponsiveSheet';
import { QUICK_REACTIONS, canEditMessage, getMessagePreview } from './chatUtils';
import { Reply, Copy, Pencil, Trash2, Undo2 } from 'lucide-react';

export default function MessageActionSheet({
  message,
  currentUserId,
  onClose,
  onReact,
  onReply,
  onCopy,
  onEdit,
  onDeleteForMe,
  onDeleteForEveryone,
}) {
  if (!message) return null;

  const senderId = (message.sender?._id || message.sender?.id || message.sender)?.toString();
  const isMe = Boolean(currentUserId && senderId === String(currentUserId));
  const isDeleted = Boolean(message.deletedForEveryone);
  const editable = canEditMessage(message, currentUserId);
  const canCopy = !isDeleted && message.messageType === 'text' && Boolean(message.content);
  const preview = getMessagePreview(message);

  const myReaction = (message.reactions || []).find(
    (r) => (r.user?._id || r.user)?.toString() === String(currentUserId)
  )?.emoji;

  return (
    <ResponsiveSheet
      open={Boolean(message)}
      onClose={onClose}
      title="Message Actions"
      description={preview.label}
      maxWidth="max-w-xs"
      showDefaultHeader={false}
      bodyClassName="p-4 space-y-3"
    >
      {/* Message Preview Strip */}
      <div className="px-3 py-2 rounded-xl bg-slate-50 border border-slate-200/80">
        <p className="text-[11px] font-bold text-slate-500">
          {isMe ? 'You' : message.sender?.name || 'Member'}
        </p>
        <p className="text-xs text-slate-800 line-clamp-2 mt-0.5 leading-snug">
          {preview.label}
        </p>
      </div>

      {/* Quick Emoji Reactions Bar */}
      {!isDeleted && (
        <div className="flex items-center justify-between gap-1 px-2 py-1.5 rounded-2xl bg-slate-50 border border-slate-200/80">
          {QUICK_REACTIONS.map((emoji) => {
            const active = myReaction === emoji;
            return (
              <button
                key={emoji}
                type="button"
                onClick={() => {
                  onReact(message, emoji);
                  onClose();
                }}
                aria-label={`React with ${emoji}`}
                className={`w-9 h-9 rounded-full text-lg flex items-center justify-center transition cursor-pointer active:scale-90 ${
                  active
                    ? 'bg-brand-100 ring-2 ring-brand-300 scale-105'
                    : 'hover:bg-white'
                }`}
              >
                {emoji}
              </button>
            );
          })}
        </div>
      )}

      {/* Action Buttons */}
      <div className="space-y-1.5">
        {!isDeleted && (
          <button
            type="button"
            onClick={() => {
              onReply(message);
              onClose();
            }}
            className="w-full px-3.5 py-2.5 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-slate-800 text-xs font-bold flex items-center gap-2.5 transition cursor-pointer"
          >
            <Reply className="w-4 h-4 text-brand-600 shrink-0" />
            <span>Reply</span>
          </button>
        )}

        {canCopy && (
          <button
            type="button"
            onClick={() => {
              onCopy(message);
              onClose();
            }}
            className="w-full px-3.5 py-2.5 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-slate-800 text-xs font-bold flex items-center gap-2.5 transition cursor-pointer"
          >
            <Copy className="w-4 h-4 text-slate-500 shrink-0" />
            <span>Copy Text</span>
          </button>
        )}

        {editable && (
          <button
            type="button"
            onClick={() => {
              onEdit(message);
              onClose();
            }}
            className="w-full px-3.5 py-2.5 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-slate-800 text-xs font-bold flex items-center gap-2.5 transition cursor-pointer"
          >
            <Pencil className="w-4 h-4 text-slate-500 shrink-0" />
            <span>Edit Message</span>
          </button>
        )}

        {isMe && !isDeleted && !message._optimisticStatus && (
          <button
            type="button"
            onClick={() => {
              onDeleteForEveryone(message);
              onClose();
            }}
            className="w-full px-3.5 py-2.5 rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 text-xs font-bold flex items-center gap-2.5 transition cursor-pointer"
          >
            <Undo2 className="w-4 h-4 shrink-0" />
            <span>Delete for Everyone</span>
          </button>
        )}

        {!message._optimisticStatus && (
          <button
            type="button"
            onClick={() => {
              onDeleteForMe(message);
              onClose();
            }}
            className="w-full px-3.5 py-2.5 rounded-xl bg-white hover:bg-rose-50 border border-slate-200 text-rose-600 text-xs font-bold flex items-center gap-2.5 transition cursor-pointer"
          >
            <Trash2 className="w-4 h-4 shrink-0" />
            <span>Delete for Me</span>
          </button>
        )}
      </div>
    </ResponsiveSheet>
  );
}
