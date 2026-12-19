import React, { useState, useEffect, useLayoutEffect, useRef, useMemo, useCallback } from 'react';
import { useSearchParams, useNavigate, useLocation, Link } from 'react-router-dom';
import API, { resolveMediaUrl } from '../services/api';
import { getSocket } from '../services/socket';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { useNotifications } from '../context/NotificationContext';
import { usePermissions } from '../context/PermissionContext';
import {
  getCachedInbox,
  getCachedMessages,
  saveInboxSnapshot,
  saveThreadMessages,
  removeThread,
  applyLiveMessageToCache,
  mergeServerMessages,
} from '../utils/chatCache';
import { formatPrice } from '../utils/format';
import { setAudioSessionType, AUDIO_SESSION_RECORD, AUDIO_SESSION_PLAYBACK } from '../utils/audioSession';
import { prefetchVoiceNote, prefetchVoiceMessages } from '../utils/voiceCache';
import ConfirmModal from '../components/ConfirmModal';
import VoiceMessageBubble from '../components/VoiceMessageBubble';
import ResponsiveSheet from '../components/ResponsiveSheet';
import MessageTicks from '../components/chat/MessageTicks';
import MessageActionSheet from '../components/chat/MessageActionSheet';
import ListingStatusChip from '../components/chat/ListingStatusChip';
import ListingThumb from '../components/chat/ListingThumb';
import LogisticsMatchSheet from '../components/logistics/LogisticsMatchSheet';
import SafetyLangToggle from '../components/SafetyLangToggle';
import useSafetyLang from '../hooks/useSafetyLang';
import { safetyCopy, chatFlagText } from '../utils/safetyCopy';
import { SITE_URL } from '../utils/seo';
import {
  formatBubbleTime,
  formatDateSeparator,
  formatInboxTime,
  formatLastSeen,
  formatVoiceDuration,
  isSameCalendarDay,
  getMessagePreview,
  getMessageTickStatus,
  sortConversations,
  groupReactions,
  getQuickStarters,
  normalizeWaveformBars,
  getListingPreview,
  getConversationPartnerId,
} from '../components/chat/chatUtils';
import { hapticTap, hapticMedium, hapticLongPress, hapticSuccess } from '../utils/haptics';
import {
  Send,
  ShieldCheck,
  MessageSquare,
  ExternalLink,
  MoreVertical,
  Ban,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Inbox,
  UserX,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ChevronDown,
  Tag,
  MapPin,
  Check,
  X,
  RotateCcw,
  Sparkles,
  CheckCircle,
  Star,
  ThumbsUp,
  ThumbsDown,
  Minus,
  Compass,
  Loader2,
  Search,
  ShieldAlert,
  Mic,
  Trash2,
  Pin,
  PinOff,
  Mail,
  MailOpen,
  Reply,
  Smile,
  Pencil,
  ArrowDown,
  Pause,
  Play,
  Share2,
  Navigation,
  Clock,
  Copy,
  Flag,
  Truck,
  Phone,
} from 'lucide-react';

const DRAFTS_STORAGE_KEY = 'obuy_chat_drafts_v1';

const loadSavedDrafts = () => {
  try {
    const raw = sessionStorage.getItem(DRAFTS_STORAGE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
};

const saveDraftsMap = (map) => {
  try {
    sessionStorage.setItem(DRAFTS_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota issues
  }
};

// Merge the newest server page into the open thread. When the server says older history
// exists (hasMore), messages already loaded above that page are kept instead of dropped.
const mergeLatestPage = (prev, freshMsgs, hasMore, keepIds) => {
  const merged = mergeServerMessages(prev, freshMsgs, keepIds);
  if (!hasMore || !freshMsgs.length) return merged;
  const oldestFresh = new Date(freshMsgs[0].createdAt || 0).getTime();
  const mergedIds = new Set(merged.map((m) => String(m?._id || '')));
  const older = (prev || []).filter(
    (m) =>
      m &&
      !m._optimisticStatus &&
      m._id &&
      !mergedIds.has(String(m._id)) &&
      new Date(m.createdAt || 0).getTime() < oldestFresh
  );
  return older.length ? [...older, ...merged] : merged;
};

const MESSAGE_PAGE_SIZE = 50;

// Chat anti-scam copy (server scoring in backend/src/utils/chatSafety.js decides new messages)
const LEGACY_SCAM_PATTERN =
 /(?:send|wire|pay|transfer)\s+(?:transport|delivery|fare|advance|commitment|deposit)|pay\s+before\s+seeing|chat\s+on\s+whatsapp\s+only|take\s+this\s+offline|fake\s+alert|credited\s+your\s+account|release\s+the\s+item/i;
const DEFAULT_SAFETY_NOTE =
 'Stay safe: never pay transport fees or send money before inspecting in person. Keep deals in oBuy chat.';
const SENDER_SAFETY_NOTE = 'A safety tip is shown with this message. Keep payments and contact details in oBuy chat.';

// G16 meetup helpers (mirror backend/src/services/meetupService.js)
const MEETUP_FOLLOW_UP_AFTER_MS = 60 * 60 * 1000;
const MEETUP_FOLLOW_UP_DISMISSED_KEY = 'obuy_meetup_followup_dismissed';
const meetupStatusOf = (meetup) =>
  meetup?.status === 'accepted' || meetup?.status === 'declined' ? meetup.status : 'proposed';
const isMeetupFollowUpDue = (meetup, now = Date.now()) => {
  if (meetupStatusOf(meetup) !== 'accepted') return false;
  if (Array.isArray(meetup.arrivals) && meetup.arrivals.length > 0) return true;
  const when = meetup.scheduledFor ? new Date(meetup.scheduledFor).getTime() : NaN;
  return Number.isFinite(when) && now >= when + MEETUP_FOLLOW_UP_AFTER_MS;
};
const formatMeetupTime = (value) => {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('en-NG', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true });
};
const readDismissedFollowUps = () => {
  try {
    const raw = JSON.parse(localStorage.getItem(MEETUP_FOLLOW_UP_DISMISSED_KEY) || '[]');
    return Array.isArray(raw) ? raw.slice(-50) : [];
  } catch {
    return [];
  }
};

const isDraftConvId = (id) => String(id || '').startsWith('draft_');

const buildDraftConversation = (listing, currentUser) => {
  if (!listing?._id || !currentUser) return null;
  const sellerObj =
    listing.seller && typeof listing.seller === 'object'
      ? listing.seller
      : listing.seller
      ? { _id: listing.seller, name: 'Seller' }
      : null;
  const buyerId = (currentUser._id || currentUser.id)?.toString();
  const sellerId = (sellerObj?._id || sellerObj?.id)?.toString();
  if (!buyerId || !sellerId || buyerId === sellerId) return null;

  const buyerObj = {
    _id: buyerId,
    name: currentUser.name || 'You',
    avatar: currentUser.avatar || '',
  };

  return {
    _id: `draft_${listing._id}`,
    _isDraft: true,
    participants: [buyerObj, sellerObj],
    listing,
    listingSnapshot: {
      title: listing.title || '',
      price: listing.price ?? null,
      priceType: listing.priceType || 'fixed',
      mode: listing.mode || 'product',
      imageUrl: listing.images?.[0]?.url || '',
    },
    initiator: buyerObj,
    receiver: sellerObj,
    status: 'pending',
    senderMessageCount: 0,
    lastMessage: null,
    unreadCount: 0,
    isPinned: false,
  };
};

export default function ChatPage() {
  const { user, openAuthModal } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();
  const initialConversationId = searchParams.get('conversationId');
  const composeListingParam = searchParams.get('composeListing');
  const currentUserId = (user?._id || user?.id)?.toString();
  const cachedInbox = getCachedInbox(currentUserId);
  // Only the desktop split view restores the last open thread; on mobile /messages opens the inbox
  const isDesktopViewport = typeof window !== 'undefined' && window.innerWidth >= 768;
  const startingConvId =
    initialConversationId ||
    (composeListingParam ? `draft_${composeListingParam}` : null) ||
    (isDesktopViewport ? cachedInbox?.lastActiveConvId : null) ||
    null;
  const cachedInitialMsgs =
    startingConvId && !isDraftConvId(startingConvId)
      ? getCachedMessages(currentUserId, startingConvId)
      : null;

  const [draftConversation, setDraftConversation] = useState(() => {
    const stateListing = location.state?.composeListing;
    if (composeListingParam && stateListing && String(stateListing._id) === String(composeListingParam)) {
      return buildDraftConversation(stateListing, user);
    }
    return null;
  });
  const [loadingDraftListing, setLoadingDraftListing] = useState(() =>
    Boolean(
      composeListingParam &&
        (!location.state?.composeListing ||
          String(location.state.composeListing._id) !== String(composeListingParam))
    )
  );
  const [conversations, setConversations] = useState(() =>
    sortConversations(cachedInbox?.conversations || [])
  );
  const [inboxTab, setInboxTab] = useState('primary'); // 'primary' | 'requests'
  const [inboxSearch, setInboxSearch] = useState('');
  const [inboxFilter, setInboxFilter] = useState('all'); // 'all' | 'unread' | 'buying' | 'selling'
  const [activeConvId, setActiveConvId] = useState(startingConvId);
  // Person view: a person's product chats grouped together (opened from a grouped row or ?person=<userId>)
  const personParam = searchParams.get('person');
  const [inboxPersonId, setInboxPersonId] = useState(() => personParam || null);
  const [closedItemsOpen, setClosedItemsOpen] = useState(false);
  const [inboxSynced, setInboxSynced] = useState(false);
  const personParamRef = useRef(personParam);
  const [messages, setMessages] = useState(() => cachedInitialMsgs || []);
  const [drafts, setDrafts] = useState(() => loadSavedDrafts());
  const [messageText, setMessageText] = useState(() =>
    startingConvId ? loadSavedDrafts()[startingConvId] || '' : ''
  );
  const [loadingConvs, setLoadingConvs] = useState(() => !cachedInbox);
  const [loadingMessages, setLoadingMessages] = useState(() =>
    Boolean(startingConvId && !isDraftConvId(startingConvId) && !cachedInitialMsgs)
  );
  const [partnerTyping, setPartnerTyping] = useState(false);
  const [partnerRecording, setPartnerRecording] = useState(false);
  const [presenceMap, setPresenceMap] = useState({});
  const [blockedUsers, setBlockedUsers] = useState(() => cachedInbox?.blockedUsers || []);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [actionLoading, setActionLoading] = useState(false);

  // WhatsApp Phase 1 & 2 Thread Interaction State
  const [replyTarget, setReplyTarget] = useState(null);
  const [editingMessage, setEditingMessage] = useState(null);
  const [activeMessageAction, setActiveMessageAction] = useState(null);
  const [unreadDividerMsgId, setUnreadDividerMsgId] = useState(null);
  const [unreadDividerCount, setUnreadDividerCount] = useState(0);
  const [highlightedMsgId, setHighlightedMsgId] = useState(null);
  const [showScrollDown, setShowScrollDown] = useState(false);
  const [newMessagesBelow, setNewMessagesBelow] = useState(0);
  const [inChatSearchOpen, setInChatSearchOpen] = useState(false);
  const [inChatSearchQuery, setInChatSearchQuery] = useState('');
  const [inChatMatchIdx, setInChatMatchIdx] = useState(0);
  const [safetyExpanded, setSafetyExpanded] = useState(false);

  // Swipe-to-Reply Touch State
  const [swipingMsgId, setSwipingMsgId] = useState(null);
  const [swipeOffset, setSwipeOffset] = useState(0);

 // In-Chat Offer State
 const [makeOfferModalOpen, setMakeOfferModalOpen] = useState(false);
 const [offerAmount, setOfferAmount] = useState('');
 const [offerNote, setOfferNote] = useState('');
 const [offerSubmitting, setOfferSubmitting] = useState(false);

 // Counter Offer Modal State
 const [counterModalOpen, setCounterModalOpen] = useState(false);
 const [counterMessageId, setCounterMessageId] = useState(null);
 const [counterAmount, setCounterAmount] = useState('');
 const [counterSubmitting, setCounterSubmitting] = useState(false);
 // Offer ids with an accept/decline request in flight (blocks double taps)
 const [offerActionPending, setOfferActionPending] = useState({});
 const offerActionPendingRef = useRef({});

 // Safe Meetup Spot Preset Modal State
 const [meetupModalOpen, setMeetupModalOpen] = useState(false);
 const [meetupSubmitting, setMeetupSubmitting] = useState(false);
 const [logisticsSheetOpen, setLogisticsSheetOpen] = useState(false);
 const [sharingLogistics, setSharingLogistics] = useState(false);
 const [meetupWhen, setMeetupWhen] = useState('');
 const [meetupBusyId, setMeetupBusyId] = useState(null);
 const [shareMeetupMsg, setShareMeetupMsg] = useState(null);
 const [dismissedFollowUps, setDismissedFollowUps] = useState(readDismissedFollowUps);
 const [safetyLang] = useSafetyLang();
 const sc = safetyCopy(safetyLang);
 const [smartSpots, setSmartSpots] = useState([]);
 const [loadingSmartSpots, setLoadingSmartSpots] = useState(false);
 const [locationStatus, setLocationStatus] = useState('idle'); // 'detecting' | 'gps' | 'fallback' | 'manual'
 const [manualLocationInput, setManualLocationInput] = useState('');

 // Leave Feedback / Review Modal State (In-Chat)
 const [reviewModalOpen, setReviewModalOpen] = useState(false);
 const [reviewType, setReviewType] = useState('positive');
 const [reviewStars, setReviewStars] = useState(5);
 const [reviewAccuracy, setReviewAccuracy] = useState(5);
 const [reviewCommunication, setReviewCommunication] = useState(5);
 const [reviewPunctuality, setReviewPunctuality] = useState(5);
 const [reviewComment, setReviewComment] = useState('');
 const [reviewSubmitting, setReviewSubmitting] = useState(false);

 // AI Deal Safety Checklist Modal State
 const [aiSafetyModalOpen, setAiSafetyModalOpen] = useState(false);

 // Confirm Modal State
 const [confirmModalConfig, setConfirmModalConfig] = useState({
 isOpen: false,
 title: '',
 message: '',
 confirmText: '',
 variant: 'danger',
 icon: AlertTriangle,
 onConfirm: () => {},
 });

  // Older history paging (newest page loads first; older pages load on scroll-up)
  const [hasOlderMessages, setHasOlderMessages] = useState(false);
  const [loadingOlderMessages, setLoadingOlderMessages] = useState(false);
  const hasOlderRef = useRef(false);
  const loadingOlderRef = useRef(false);
  const olderScrollAnchorRef = useRef(null);
  const loadOlderRef = useRef(() => {});

  const messagesContainerRef = useRef(null);
  const messagesEndRef = useRef(null);
  const textareaRef = useRef(null);
  const socketRef = useRef(null);
  const activeConvIdRef = useRef(activeConvId);
  // Conversation the currently displayed `messages` belong to (guards cache writes on switch)
  const messagesConvIdRef = useRef(startingConvId);
  const currentUserIdRef = useRef(currentUserId);
  const conversationsRef = useRef(conversations);
  conversationsRef.current = conversations;
  const draftConversationRef = useRef(draftConversation);
  draftConversationRef.current = draftConversation;
  const promotedConvIdRef = useRef(null);
  const promotedHadHistoryRef = useRef(false);
  const creatingConvPromiseRef = useRef(null);
  const typingTimeoutRef = useRef(null);
  const isNearBottomRef = useRef(true);
  const forceScrollNextRef = useRef(true);
  const messageRefsMap = useRef(new Map());
  const highlightTimerRef = useRef(null);
  const meetupFetchReqIdRef = useRef(0);
  const meetupModalOpenRef = useRef(false);
  meetupModalOpenRef.current = meetupModalOpen;

  // Voice Recorder Refs (Phase 3: Live Waveform + Pause/Resume + Preview)
  const mediaRecorderRef = useRef(null);
  const recordingConvIdRef = useRef(null);
  const audioChunksRef = useRef([]);
  const micHealthRef = useRef(null);
  const recordingStreamRef = useRef(null);
  const recordingTimerRef = useRef(null);
  const recordingSecondsRef = useRef(0);
  const recordingActionRef = useRef('cancel'); // 'cancel' | 'send' | 'preview'
  const wakeLockRef = useRef(null);
  const audioCtxRef = useRef(null);
  const analyserIntervalRef = useRef(null);
  const allWaveformSamplesRef = useRef([]);
  const previewAudioRef = useRef(null);

  const [isRecording, setIsRecording] = useState(false);
  const [isRecordingPaused, setIsRecordingPaused] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [liveWaveform, setLiveWaveform] = useState([]);
  const [recordedPreview, setRecordedPreview] = useState(null); // { blob, url, duration, mimeType, waveform }
  const [previewPlaying, setPreviewPlaying] = useState(false);
  const [uploadingVoice, setUploadingVoice] = useState(false);

  // WhatsApp-style Long-Press Chat Action Sheet State (Primary & Requests)
  const [chatActionSheetConv, setChatActionSheetConv] = useState(null);
  const longPressTimerRef = useRef(null);
  const longPressOriginRef = useRef({ x: 0, y: 0 });
  const longPressTriggeredRef = useRef(false);

  // Bubble Long-Press & Swipe-to-Reply Refs
  const msgLongPressTimerRef = useRef(null);
  const msgTouchOriginRef = useRef({ x: 0, y: 0, msg: null, lockedHorizontal: false });

  const { showToast } = useToast();
  const { setActiveConversationId, refreshUnreadCount, requestNotificationPermission } = useNotifications();
  const { ensurePermission, openRecoveryGuide } = usePermissions();

  useEffect(() => {
    currentUserIdRef.current = currentUserId;
  }, [currentUserId]);

  useEffect(() => {
    activeConvIdRef.current = activeConvId;
    setActiveConversationId(activeConvId);
    return () => {
      setActiveConversationId(null);
    };
  }, [activeConvId, setActiveConversationId]);

  // Helper to scroll messages pane smoothly to bottom
  const scrollToBottom = useCallback((smooth = false) => {
    const el = messagesContainerRef.current;
    if (!el) return;
    requestAnimationFrame(() => {
      if (smooth) {
        el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
      } else {
        el.scrollTop = el.scrollHeight;
      }
      isNearBottomRef.current = true;
      setShowScrollDown(false);
      setNewMessagesBelow(0);
    });
  }, []);

  // Scroll to a specific message & pulse-highlight it (used by Reply quote tap & In-Chat Search)
  const jumpToMessage = useCallback((msgId) => {
    if (!msgId) return;
    const node = messageRefsMap.current.get(String(msgId));
    if (!node) {
      showToast('Original message is not loaded in this view.', 'info');
      return;
    }
    node.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setHighlightedMsgId(String(msgId));
    if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
    highlightTimerRef.current = setTimeout(() => {
      setHighlightedMsgId(null);
    }, 1700);
  }, [showToast]);

  // Track whether user is near bottom of the chat pane
  const handleMessagesScroll = useCallback(() => {
    const el = messagesContainerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const nearBottom = distanceFromBottom < 90;
    isNearBottomRef.current = nearBottom;
    setShowScrollDown(!nearBottom);
    if (nearBottom) {
      setNewMessagesBelow(0);
    }
    if (el.scrollTop < 150 && hasOlderRef.current && !loadingOlderRef.current) {
      loadOlderRef.current();
    }
  }, []);

  // Cleanup timers, wake lock, audio contexts, and microphone tracks on unmount
  useEffect(() => {
    return () => {
      if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
      if (recordingTimerRef.current) clearInterval(recordingTimerRef.current);
      if (analyserIntervalRef.current) clearInterval(analyserIntervalRef.current);
      if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
      if (msgLongPressTimerRef.current) clearTimeout(msgLongPressTimerRef.current);
      if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
      if (audioCtxRef.current) {
        audioCtxRef.current.close().catch(() => {});
        audioCtxRef.current = null;
      }
      if (wakeLockRef.current) {
        wakeLockRef.current.release().catch(() => {});
        wakeLockRef.current = null;
      }
      if (recordingStreamRef.current) {
        recordingStreamRef.current.getTracks().forEach((t) => t.stop());
        setAudioSessionType(AUDIO_SESSION_PLAYBACK);
      }
    };
  }, []);

  // Revoke preview blob URL on replacement/unmount
  useEffect(() => {
    return () => {
      if (recordedPreview?.url) {
        URL.revokeObjectURL(recordedPreview.url);
      }
    };
  }, [recordedPreview]);

  // Fetch blocked users
  const fetchBlockedUsers = async () => {
    try {
      const res = await API.get('/chat/blocked-users');
      if (res.data?.success) {
        setBlockedUsers(res.data.blockedUsers || []);
      }
    } catch {
      // Ignore
    }
  };

  // Fetch all user conversations (shared helper for initial mount & new-thread live sync)
  const fetchConversationsList = useCallback(async (silent = false) => {
    try {
      const res = await API.get('/chat/conversations');
      if (res.data?.success) {
        const list = sortConversations(res.data.conversations || []);
        setConversations(list);

        // Hydrate initial presenceMap from server payload
        const initialPresence = {};
        const partnerIds = [];
        list.forEach((c) => {
          const partner = (c.participants || []).find(
            (p) => (p?._id || p?.id || p)?.toString() !== currentUserIdRef.current
          );
          const pid = (partner?._id || partner?.id || partner)?.toString();
          if (pid) {
            partnerIds.push(pid);
            if (c.partnerPresence) {
              initialPresence[pid] = c.partnerPresence;
            }
          }
        });
        if (Object.keys(initialPresence).length > 0) {
          setPresenceMap((prev) => ({ ...prev, ...initialPresence }));
        }
        if (partnerIds.length > 0 && socketRef.current) {
          socketRef.current.emit('presence_query', { userIds: partnerIds });
        }

        setInboxSynced(true);

        if (!silent && !activeConvIdRef.current && list.length > 0 && window.innerWidth >= 768) {
          // Opened from a profile (?person=<userId>): start on that person's latest chat
          const personId = personParamRef.current;
          const personFirst = personId
            ? list.find((c) => getConversationPartnerId(c, currentUserIdRef.current) === personId)
            : null;
          setActiveConvId((personFirst || list[0])._id);
        }
      }
    } catch (err) {
      console.error('Error fetching conversations:', err);
    } finally {
      if (!silent) setLoadingConvs(false);
    }
  }, []);

  // Register Socket.IO listeners once with full cleanup (prevents listener duplication & room leaks)
  useEffect(() => {
    const socket = getSocket();
    socketRef.current = socket;

    const handleReceiveMessage = (newMsg) => {
      if (!newMsg) return;
      // WhatsApp-style: download incoming voice notes as soon as they are received
      if (newMsg.messageType === 'voice' && newMsg.voice?.url) {
        prefetchVoiceNote(newMsg.voice.url, { priority: 'high' });
      }
      const msgConvId = String(newMsg.conversation?._id || newMsg.conversation || '');
      const senderId = String(newMsg.sender?._id || newMsg.sender?.id || newMsg.sender || '');
      const isFromMe = Boolean(currentUserIdRef.current && senderId === currentUserIdRef.current);
      if (msgConvId && newMsg._id && currentUserIdRef.current) {
        // Keep the retained copy of this thread current, even if it is not the open chat
        applyLiveMessageToCache(currentUserIdRef.current, { ...newMsg, conversation: newMsg.conversation?._id || newMsg.conversation || msgConvId });
      }

      if (msgConvId && msgConvId === String(activeConvIdRef.current || '')) {
        setPartnerTyping(false);
        setPartnerRecording(false);
        setMessages((prev) => {
          // Reconcile optimistic message by clientTempId or _id
          if (newMsg.clientTempId) {
            const optIdx = prev.findIndex((m) => m.clientTempId === newMsg.clientTempId || m._id === newMsg.clientTempId);
            if (optIdx >= 0) {
              const next = [...prev];
              next[optIdx] = newMsg;
              return next;
            }
          }
          if (prev.some((m) => m._id === newMsg._id)) return prev;
          return [...prev, newMsg];
        });

        if (isFromMe || isNearBottomRef.current) {
          forceScrollNextRef.current = true;
        } else {
          setNewMessagesBelow((n) => n + 1);
          setShowScrollDown(true);
        }

        // Immediately mark incoming message as read when viewing this thread in foreground
        if (!isFromMe && !document.hidden) {
          socket.emit('mark_read', { conversationId: msgConvId });
        }
      }

      setConversations((prev) =>
        sortConversations(
          prev.map((c) =>
            String(c._id) === msgConvId
              ? {
                  ...c,
                  lastMessage: newMsg,
                  lastMessageAt: newMsg.createdAt || new Date().toISOString(),
                  hasPendingOffer:
                    newMsg.messageType === 'offer' && newMsg.offer?.status === 'pending'
                      ? true
                      : c.hasPendingOffer,
                  unreadCount:
                    msgConvId === String(activeConvIdRef.current || '') && !document.hidden
                      ? 0
                      : isFromMe
                        ? c.unreadCount || 0
                        : (c.unreadCount || 0) + 1,
                }
              : c
          )
        )
      );
    };

    // Keep ALL non-active inbox rows live-updating and auto-sorting to top on new incoming messages
    const handleNewNotificationForInbox = (payload) => {
      if (!payload?.conversationId) return;
      // Pre-download voice notes that arrive while the chat is not open
      const notifiedMsg = payload.message;
      if (notifiedMsg?.messageType === 'voice' && notifiedMsg.voice?.url) {
        prefetchVoiceNote(notifiedMsg.voice.url, { priority: 'high' });
      } else if (payload.messageType === 'voice' && payload.voice?.url) {
        prefetchVoiceNote(payload.voice.url, { priority: 'high' });
      }
      const targetId = String(payload.conversationId);
      const isActive = targetId === String(activeConvIdRef.current || '');
      if (payload.message && payload.message._id && currentUserIdRef.current) {
        applyLiveMessageToCache(currentUserIdRef.current, { ...payload.message, conversation: payload.message.conversation?._id || payload.message.conversation || targetId });
      }
      const senderId = String(payload.senderId || '');
      const isFromMe = Boolean(currentUserIdRef.current && senderId === currentUserIdRef.current);

      // The personal user room still delivers while the conv room is rejoining after a reconnect:
      // make sure the open thread never misses that message (deduped by _id / clientTempId).
      if (isActive && payload.message?._id) {
        const incoming = payload.message;
        if (isNearBottomRef.current) {
          forceScrollNextRef.current = true;
        }
        setMessages((prev) => {
          if (prev.some((m) => m._id === incoming._id)) return prev;
          if (incoming.clientTempId) {
            const optIdx = prev.findIndex(
              (m) => m.clientTempId === incoming.clientTempId || m._id === incoming.clientTempId
            );
            if (optIdx >= 0) {
              const next = [...prev];
              next[optIdx] = incoming;
              return next;
            }
          }
          return [...prev, incoming];
        });
        if (!isFromMe && !document.hidden) {
          socket.emit('mark_read', { conversationId: targetId });
        }
      }

      const existsInInbox = conversationsRef.current.some((c) => String(c._id) === targetId);
      if (!existsInInbox) {
        // Brand-new conversation started by another user: sync silently outside setState
        fetchConversationsList(true);
      } else {
        setConversations((prev) => {
          if (!prev.some((c) => String(c._id) === targetId)) return prev;
          return sortConversations(
            prev.map((c) => {
              if (String(c._id) !== targetId) return c;
              // If it's already the active room, handleReceiveMessage handles exact count
              if (isActive) {
                return {
                  ...c,
                  lastMessage: payload.message || c.lastMessage,
                  lastMessageAt: payload.createdAt || new Date().toISOString(),
                };
              }
              return {
                ...c,
                lastMessage: payload.message || c.lastMessage,
                lastMessageAt: payload.createdAt || new Date().toISOString(),
                unreadCount: isFromMe ? c.unreadCount || 0 : (c.unreadCount || 0) + 1,
              };
            })
          );
        });
      }
    };

    const handleMessagesRead = ({ conversationId, readerId }) => {
      if (!conversationId || !readerId) return;
      const cid = String(conversationId);
      const rid = String(readerId);

      if (cid === String(activeConvIdRef.current || '')) {
        setMessages((prev) =>
          prev.map((m) => {
            const readBy = Array.isArray(m.readBy) ? m.readBy : [];
            const deliveredTo = Array.isArray(m.deliveredTo) ? m.deliveredTo : [];
            const alreadyRead = readBy.some((id) => String(id?._id || id) === rid);
            if (alreadyRead) return m;
            return {
              ...m,
              readBy: [...readBy, rid],
              deliveredTo: deliveredTo.some((id) => String(id?._id || id) === rid)
                ? deliveredTo
                : [...deliveredTo, rid],
            };
          })
        );
      }

      setConversations((prev) =>
        prev.map((c) => {
          if (String(c._id) !== cid || !c.lastMessage) return c;
          const readBy = Array.isArray(c.lastMessage.readBy) ? c.lastMessage.readBy : [];
          if (readBy.some((id) => String(id?._id || id) === rid)) return c;
          const deliveredTo = Array.isArray(c.lastMessage.deliveredTo) ? c.lastMessage.deliveredTo : [];
          return {
            ...c,
            lastMessage: {
              ...c.lastMessage,
              readBy: [...readBy, rid],
              deliveredTo: deliveredTo.some((id) => String(id?._id || id) === rid)
                ? deliveredTo
                : [...deliveredTo, rid],
            },
          };
        })
      );
    };

    const handleMessagesDelivered = ({ conversationId, recipientId }) => {
      if (!conversationId || !recipientId) return;
      const cid = String(conversationId);
      const rid = String(recipientId);

      if (cid === String(activeConvIdRef.current || '')) {
        setMessages((prev) =>
          prev.map((m) => {
            const deliveredTo = Array.isArray(m.deliveredTo) ? m.deliveredTo : [];
            if (deliveredTo.some((id) => String(id?._id || id) === rid)) return m;
            return { ...m, deliveredTo: [...deliveredTo, rid] };
          })
        );
      }

      setConversations((prev) =>
        prev.map((c) => {
          if (String(c._id) !== cid || !c.lastMessage) return c;
          const deliveredTo = Array.isArray(c.lastMessage.deliveredTo) ? c.lastMessage.deliveredTo : [];
          if (deliveredTo.some((id) => String(id?._id || id) === rid)) return c;
          return {
            ...c,
            lastMessage: {
              ...c.lastMessage,
              deliveredTo: [...deliveredTo, rid],
            },
          };
        })
      );
    };

    const handleMessageUpdated = (updatedMsg) => {
      if (!updatedMsg?._id) return;
      const msgConvId = String(updatedMsg.conversation?._id || updatedMsg.conversation || '');
      if (msgConvId === String(activeConvIdRef.current || '')) {
        setMessages((prev) => prev.map((m) => (m._id === updatedMsg._id ? updatedMsg : m)));
      }
      setConversations((prev) =>
        prev.map((c) =>
          String(c._id) === msgConvId && c.lastMessage?._id === updatedMsg._id
            ? { ...c, lastMessage: updatedMsg }
            : c
        )
      );
    };

    const handleMessageDeleted = ({ conversationId, message: deletedMsg }) => {
      if (!deletedMsg?._id) return;
      const cid = String(conversationId || deletedMsg.conversation || '');
      if (cid === String(activeConvIdRef.current || '')) {
        setMessages((prev) => prev.map((m) => (m._id === deletedMsg._id ? deletedMsg : m)));
      }
      setConversations((prev) =>
        prev.map((c) =>
          String(c._id) === cid && c.lastMessage?._id === deletedMsg._id
            ? { ...c, lastMessage: deletedMsg }
            : c
        )
      );
    };

    const handleUserPresence = ({ userId: uid, isOnline, lastSeenAt }) => {
      if (!uid) return;
      setPresenceMap((prev) => ({
        ...prev,
        [String(uid)]: { isOnline: Boolean(isOnline), lastSeenAt: lastSeenAt || prev[String(uid)]?.lastSeenAt || null },
      }));
    };

    const handlePresenceSnapshot = (snapshot) => {
      if (!snapshot || typeof snapshot !== 'object') return;
      setPresenceMap((prev) => ({ ...prev, ...snapshot }));
    };

    const handleOfferUpdated = (updatedMsg) => {
      if (!updatedMsg) return;
      const msgConvId = String(updatedMsg.conversation?._id || updatedMsg.conversation || '');
      // An answered offer clears the "Offer pending" chip (a counter offer arrives as a new pending offer)
      if (msgConvId && updatedMsg.offer?.status && updatedMsg.offer.status !== 'pending') {
        setConversations((prev) =>
          prev.map((c) => (String(c._id) === msgConvId ? { ...c, hasPendingOffer: false } : c))
        );
      }
      if (msgConvId && msgConvId !== String(activeConvIdRef.current || '')) return;
      setMessages((prev) => prev.map((m) => (m._id === updatedMsg._id ? updatedMsg : m)));
    };

    // Keep the Sold / Removed chips live when a seller marks a listing sold or deletes it
    const handleListingStatusChanged = ({ id, status } = {}) => {
      if (!id || !status) return;
      setConversations((prev) =>
        prev.map((c) =>
          c.listing && String(c.listing._id || c.listing) === String(id)
            ? { ...c, listing: { ...c.listing, status } }
            : c
        )
      );
    };

    const handleListingDeleted = ({ id } = {}) => {
      if (!id) return;
      setConversations((prev) =>
        prev.map((c) => {
          if (!c.listing || String(c.listing._id || c.listing) !== String(id)) return c;
          const l = typeof c.listing === 'object' ? c.listing : {};
          return {
            ...c,
            listing: null,
            listingRemoved: true,
            listingSnapshot: {
              title: l.title || c.listingSnapshot?.title || '',
              price: l.price ?? c.listingSnapshot?.price,
              priceType: l.priceType || c.listingSnapshot?.priceType,
              image: '',
            },
          };
        })
      );
    };

    const handleConversationAccepted = ({ conversationId }) => {
      setConversations((prev) =>
        prev.map((c) => (String(c._id) === String(conversationId) ? { ...c, status: 'accepted' } : c))
      );
    };

    const handleConversationDeclined = ({ conversationId }) => {
      setConversations((prev) =>
        prev.map((c) => (String(c._id) === String(conversationId) ? { ...c, status: 'declined' } : c))
      );
    };

    const handleUserTyping = (payload) => {
      if (!payload?.conversationId || String(payload.conversationId) === String(activeConvIdRef.current || '')) {
        setPartnerTyping(true);
      }
    };

    const handleUserStopTyping = (payload) => {
      if (!payload?.conversationId || String(payload.conversationId) === String(activeConvIdRef.current || '')) {
        setPartnerTyping(false);
      }
    };

    const handleUserRecording = (payload) => {
      if (!payload?.conversationId || String(payload.conversationId) === String(activeConvIdRef.current || '')) {
        setPartnerRecording(true);
      }
    };

    const handleUserStopRecording = (payload) => {
      if (!payload?.conversationId || String(payload.conversationId) === String(activeConvIdRef.current || '')) {
        setPartnerRecording(false);
      }
    };

    socket.on('receive_message', handleReceiveMessage);
    socket.on('new_message_notification', handleNewNotificationForInbox);
    socket.on('messages_read', handleMessagesRead);
    socket.on('messages_delivered', handleMessagesDelivered);
    socket.on('message_updated', handleMessageUpdated);
    socket.on('message_deleted', handleMessageDeleted);
    socket.on('user_presence', handleUserPresence);
    socket.on('presence_snapshot', handlePresenceSnapshot);
    socket.on('offer_updated', handleOfferUpdated);
    socket.on('conversation_accepted', handleConversationAccepted);
    socket.on('listing_status_changed', handleListingStatusChanged);
    socket.on('listing_deleted', handleListingDeleted);
    socket.on('conversation_declined', handleConversationDeclined);
    socket.on('user_typing', handleUserTyping);
    socket.on('user_stop_typing', handleUserStopTyping);
    socket.on('user_recording', handleUserRecording);
    socket.on('user_stop_recording', handleUserStopRecording);

    return () => {
      socket.off('receive_message', handleReceiveMessage);
      socket.off('new_message_notification', handleNewNotificationForInbox);
      socket.off('messages_read', handleMessagesRead);
      socket.off('messages_delivered', handleMessagesDelivered);
      socket.off('message_updated', handleMessageUpdated);
      socket.off('message_deleted', handleMessageDeleted);
      socket.off('user_presence', handleUserPresence);
      socket.off('presence_snapshot', handlePresenceSnapshot);
      socket.off('offer_updated', handleOfferUpdated);
      socket.off('conversation_accepted', handleConversationAccepted);
      socket.off('listing_status_changed', handleListingStatusChanged);
      socket.off('listing_deleted', handleListingDeleted);
      socket.off('conversation_declined', handleConversationDeclined);
      socket.off('user_typing', handleUserTyping);
      socket.off('user_stop_typing', handleUserStopTyping);
      socket.off('user_recording', handleUserRecording);
      socket.off('user_stop_recording', handleUserStopRecording);
    };
  }, [fetchConversationsList]);

  // Silent catch-up after socket reconnect, network recovery, or returning to the tab.
  // Cached chats stay on screen; the background refresh merges anything missed.
  useEffect(() => {
    const socket = getSocket();
    let timer = null;
    let lastRun = 0;
    const runCatchUp = () => {
      const now = Date.now();
      const wait = now - lastRun < 1500 ? 1500 - (now - lastRun) : 250;
      if (timer) return;
      timer = setTimeout(() => {
        timer = null;
        lastRun = Date.now();
        fetchConversationsList(true);
        const cid = activeConvIdRef.current;
        if (!cid || isDraftConvId(cid)) return;
        API.get(`/chat/conversations/${cid}/messages`)
          .then((res) => {
            if (!res.data?.success) return;
            if (String(activeConvIdRef.current || '') !== String(cid)) return;
            const freshMsgs = res.data.messages || [];
            messagesConvIdRef.current = cid;
            setMessages((prev) => mergeLatestPage(prev, freshMsgs, Boolean(res.data.hasMore)));
            if (currentUserIdRef.current && String(messagesConvIdRef.current || '') === String(cid)) {
              saveThreadMessages(currentUserIdRef.current, cid, freshMsgs);
            }
          })
          .catch(() => {});
      }, wait);
    };

    // After every (re)connect the server has forgotten our rooms: rejoin the open thread
    const rejoinActive = (attempt = 0) => {
      const cid = activeConvIdRef.current;
      if (!cid || isDraftConvId(cid)) return;
      socket.emit('join_conversation', { conversationId: cid }, (ack) => {
        if (ack && ack.ok === false && ack.error === 'unauthorized' && attempt < 2) {
          setTimeout(() => rejoinActive(attempt + 1), 1500);
        }
      });
    };
    const onConnect = () => {
      rejoinActive();
      runCatchUp();
    };
    const onOnline = () => runCatchUp();
    const onVisibility = () => {
      if (!document.hidden) runCatchUp();
    };
    socket.on('connect', onConnect);
    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      if (timer) clearTimeout(timer);
      socket.off('connect', onConnect);
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [fetchConversationsList]);

  // Mark active thread read immediately when user returns to browser tab
  useEffect(() => {
    const onVisibilityChange = () => {
      if (
        !document.hidden &&
        activeConvIdRef.current &&
        !isDraftConvId(activeConvIdRef.current) &&
        socketRef.current
      ) {
        socketRef.current.emit('mark_read', { conversationId: activeConvIdRef.current });
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, []);

  // Keep inbox & active thread synced in SWR cache for instant route returns
  useEffect(() => {
    if (!currentUserId || loadingConvs) return;
    saveInboxSnapshot(currentUserId, {
      conversations,
      blockedUsers,
      lastActiveConvId: isDraftConvId(activeConvId) ? null : activeConvId,
    });
  }, [currentUserId, conversations, blockedUsers, activeConvId, loadingConvs]);

  useEffect(() => {
    if (!activeConvId || isDraftConvId(activeConvId) || loadingMessages) return;
    // Never cache optimistic/failed placeholders
    // The active id changes one render before the message-loading effect replaces `messages`.
    // Skip the write if the displayed messages still belong to the previous chat, otherwise
    // the previous thread would be saved under the newly selected conversation.
    if (String(messagesConvIdRef.current || '') !== String(activeConvId || '')) return;
    const persistedOnly = messages.filter((m) => !m._optimisticStatus);
    if (
      persistedOnly.some((m) => {
        const cid = String(m.conversation?._id || m.conversation || '');
        return cid && cid !== String(activeConvId);
      })
    ) {
      return;
    }
    saveThreadMessages(currentUserId, activeConvId, persistedOnly);
  }, [currentUserId, activeConvId, messages, loadingMessages]);

  // Fetch all user conversations on login
  useEffect(() => {
    if (user) {
      fetchConversationsList(false);
      fetchBlockedUsers();
    }
  }, [user, fetchConversationsList]);

  // Restore saved draft & reset transient UI state when switching active conversation
  useEffect(() => {
    // When promoting a draft thread to a real DB conversation mid-send, keep composer/recording/optimistic state intact
    if (promotedConvIdRef.current && String(promotedConvIdRef.current) === String(activeConvId || '')) {
      return;
    }

    // Discard any active voice recording so audio from one thread never leaks into another
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      recordingActionRef.current = 'cancel';
      try {
        mediaRecorderRef.current.stop();
      } catch {
        cleanupRecording();
      }
    } else if (recordingStreamRef.current || recordingTimerRef.current) {
      cleanupRecording();
    }

    setReplyTarget(null);
    setEditingMessage(null);
    setActiveMessageAction(null);
    setInChatSearchOpen(false);
    setInChatSearchQuery('');
    setInChatMatchIdx(0);
    setUnreadDividerMsgId(null);
    setUnreadDividerCount(0);
    setShowScrollDown(false);
    setNewMessagesBelow(0);
    setSafetyExpanded(false);
    setRecordedPreview(null);
    setPreviewPlaying(false);
    isNearBottomRef.current = true;
    forceScrollNextRef.current = true;

    if (activeConvId) {
      const savedDraft = drafts[activeConvId] || '';
      setMessageText(savedDraft);
      requestAnimationFrame(() => {
        if (textareaRef.current) {
          textareaRef.current.style.height = 'auto';
          if (savedDraft) {
            textareaRef.current.style.height = `${Math.min(textareaRef.current.scrollHeight, 120)}px`;
          }
        }
      });
    } else {
      setMessageText('');
    }
  }, [activeConvId]);

  // Join socket room and load messages when active conversation changes (Stale-While-Revalidate)
  useEffect(() => {
    if (!activeConvId) return;

    if (isDraftConvId(activeConvId)) {
      messagesConvIdRef.current = activeConvId;
      hasOlderRef.current = false;
      loadingOlderRef.current = false;
      olderScrollAnchorRef.current = null;
      setHasOlderMessages(false);
      setLoadingOlderMessages(false);
      setPartnerTyping(false);
      setPartnerRecording(false);
      setMessages([]);
      setLoadingMessages(false);
      return;
    }

    const wasPromotedFromDraft =
      Boolean(promotedConvIdRef.current) &&
      String(promotedConvIdRef.current) === String(activeConvId);
    const shouldFetchPromotedHistory = wasPromotedFromDraft && promotedHadHistoryRef.current;
    if (wasPromotedFromDraft) {
      promotedConvIdRef.current = null;
      promotedHadHistoryRef.current = false;
    }

    let cancelled = false;
    setPartnerTyping(false);
    setPartnerRecording(false);

    const cachedMsgs = getCachedMessages(currentUserIdRef.current, activeConvId);
    messagesConvIdRef.current = activeConvId;
    hasOlderRef.current = false;
    loadingOlderRef.current = false;
    olderScrollAnchorRef.current = null;
    setHasOlderMessages(false);
    setLoadingOlderMessages(false);

    if (!wasPromotedFromDraft) {
      if (cachedMsgs) {
        setMessages(cachedMsgs);
        setLoadingMessages(false);
      } else {
        setMessages([]);
        setLoadingMessages(true);
      }
    } else {
      setLoadingMessages(false);
    }

    const socket = socketRef.current || getSocket();
    socketRef.current = socket;
    socket.emit('join_conversation', { conversationId: activeConvId }, () => {});

    const fetchMessages = async () => {
      try {
        const res = await API.get(`/chat/conversations/${activeConvId}/messages`);
        if (!cancelled && res.data?.success && String(activeConvIdRef.current || '') === String(activeConvId)) {
          const freshMsgs = res.data.messages || [];
          const more = Boolean(res.data.hasMore);
          hasOlderRef.current = more;
          setHasOlderMessages(more);
          setMessages((prev) => mergeLatestPage(prev, freshMsgs, more));
          // Download recent voice notes in this conversation before the user taps play
          prefetchVoiceMessages(freshMsgs, { priority: 'high' });
          saveThreadMessages(currentUserIdRef.current, activeConvId, freshMsgs);

          // Set "X Unread Messages" divider if opening a thread with unread incoming texts
          const unreadIds = Array.isArray(res.data.unreadMessageIds) ? res.data.unreadMessageIds : [];
          if (unreadIds.length > 0) {
            setUnreadDividerMsgId(unreadIds[0]);
            setUnreadDividerCount(unreadIds.length);
          }

          if (res.data.partnerPresence && res.data.conversation) {
            const partner = (res.data.conversation.participants || []).find(
              (p) => (p?._id || p?.id || p)?.toString() !== currentUserIdRef.current
            );
            const pid = (partner?._id || partner?.id || partner)?.toString();
            if (pid) {
              setPresenceMap((prev) => ({ ...prev, [pid]: res.data.partnerPresence }));
            }
          }

          if (res.data.conversation) {
            const fetchedConv = res.data.conversation;
            setConversations((prev) => {
              const exists = prev.some((c) => String(c._id) === String(activeConvId));
              const updated = exists
                ? prev.map((c) =>
                    String(c._id) === String(activeConvId)
                      ? { ...c, ...fetchedConv, unreadCount: 0, isMarkedUnread: false }
                      : c
                  )
                : [...prev, { ...fetchedConv, unreadCount: 0, isMarkedUnread: false }];
              return sortConversations(updated);
            });
          } else {
            setConversations((prev) =>
              prev.map((c) =>
                String(c._id) === String(activeConvId) ? { ...c, unreadCount: 0, isMarkedUnread: false } : c
              )
            );
          }
          refreshUnreadCount();
        }
      } catch (err) {
        console.error('Error fetching messages:', err);
      } finally {
        if (!cancelled) setLoadingMessages(false);
      }
    };

    if (!wasPromotedFromDraft || shouldFetchPromotedHistory) {
      fetchMessages();
    }

    return () => {
      cancelled = true;
      socket.emit('stop_typing', { conversationId: activeConvId });
      socket.emit('stop_recording_voice', { conversationId: activeConvId });
      socket.emit('leave_conversation', { conversationId: activeConvId });
    };
  }, [activeConvId, refreshUnreadCount]);

  // Load the previous page of history when the user scrolls near the top of the thread
  const loadOlderMessages = useCallback(async () => {
    const cid = activeConvIdRef.current;
    if (!cid || isDraftConvId(cid) || loadingOlderRef.current || !hasOlderRef.current) return;
    const oldest = messages.find((m) => m && !m._optimisticStatus && m.createdAt);
    if (!oldest) return;
    loadingOlderRef.current = true;
    setLoadingOlderMessages(true);
    try {
      const res = await API.get(`/chat/conversations/${cid}/messages`, {
        params: {
          before: new Date(oldest.createdAt).toISOString(),
          ...(oldest._id ? { beforeId: oldest._id } : {}),
          limit: MESSAGE_PAGE_SIZE,
        },
        skipDedupe: true,
      });
      if (!res.data?.success || String(activeConvIdRef.current || '') !== String(cid)) return;
      const olderMsgs = res.data.messages || [];
      const more = Boolean(res.data.hasMore);
      hasOlderRef.current = more;
      setHasOlderMessages(more);
      if (olderMsgs.length) {
        const el = messagesContainerRef.current;
        if (el) olderScrollAnchorRef.current = { height: el.scrollHeight, top: el.scrollTop };
        setMessages((prev) => {
          const seen = new Set(prev.map((m) => String(m?._id || '')));
          const fresh = olderMsgs.filter((m) => m?._id && !seen.has(String(m._id)));
          return fresh.length ? [...fresh, ...prev] : prev;
        });
      }
    } catch {
      // Network hiccup: the next scroll to the top retries
    } finally {
      if (String(activeConvIdRef.current || '') === String(cid)) {
        loadingOlderRef.current = false;
        setLoadingOlderMessages(false);
      }
    }
  }, [messages]);

  useEffect(() => {
    loadOlderRef.current = loadOlderMessages;
  }, [loadOlderMessages]);

  // Keep the reading position fixed after older messages are prepended (no jump)
  useLayoutEffect(() => {
    const anchor = olderScrollAnchorRef.current;
    const el = messagesContainerRef.current;
    if (!anchor || !el) return;
    olderScrollAnchorRef.current = null;
    el.scrollTop = el.scrollHeight - anchor.height + anchor.top;
  }, [messages]);

  // Smart Scroll: auto-scroll ONLY when opening a thread, sending a message, or already near bottom
  useEffect(() => {
    if (forceScrollNextRef.current || isNearBottomRef.current) {
      forceScrollNextRef.current = false;
      scrollToBottom(false);
    }
  }, [messages, activeConvId, scrollToBottom]);

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [activeConvId]);

  const getOtherParticipant = useCallback(
    (conv) => {
      if (!conv?.participants || !user) return null;
      return (
        conv.participants.find((p) => (p?._id || p?.id || p)?.toString() !== currentUserId) || null
      );
    },
    [user, currentUserId]
  );

  // Strict frontend filter: never surface or allow messaging in any self-conversation
  const validConversations = useMemo(
    () =>
      sortConversations(
        conversations.filter((c) => {
          const partner = getOtherParticipant(c);
          const pId = (partner?._id || partner?.id || partner)?.toString();
          return Boolean(pId && currentUserId && pId !== currentUserId);
        })
      ),
    [conversations, getOtherParticipant, currentUserId]
  );

  const isActiveDraft = isDraftConvId(activeConvId);
  const activeConversation = isActiveDraft
    ? draftConversation && String(draftConversation._id) === String(activeConvId)
      ? draftConversation
      : null
    : validConversations.find((c) => c._id === activeConvId);
  // Only link to a listing that still exists (prevents /listing/undefined links)
  const activeListingId = (() => {
    const l = activeConversation?.listing;
    const id = l && typeof l === 'object' ? l._id || l.id : l;
    return id && String(id) !== 'undefined' && String(id) !== 'null' && !activeConversation?.listingRemovedAt
      ? String(id)
      : null;
  })();
  const otherUser = getOtherParticipant(activeConversation) || { name: 'Seller' };
  const otherUserId = (otherUser?._id || otherUser?.id)?.toString();
  const isSelfConversation = Boolean(!otherUserId || otherUserId === currentUserId);
  const isOtherUserBlocked = blockedUsers.some(
    (b) => (b._id || b.id || b)?.toString() === otherUserId
  );

  const activePartnerPresence = otherUserId
    ? presenceMap[otherUserId] || activeConversation?.partnerPresence || {
        isOnline: false,
        lastSeenAt: otherUser?.lastSeenAt || null,
      }
    : { isOnline: false, lastSeenAt: null };

  // Seller vs Buyer Context
  const isConvSeller = useCallback(
    (conv) => {
      if (!conv || !currentUserId) return false;
      const sellerId = (conv.listing?.seller?._id || conv.listing?.seller)?.toString();
      if (sellerId) return sellerId === currentUserId;
      return (
        (conv.receiver?._id || conv.receiver)?.toString() === currentUserId &&
        (conv.initiator?._id || conv.initiator)?.toString() !== currentUserId
      );
    },
    [currentUserId]
  );

  const isListingSeller = isConvSeller(activeConversation);

  // TikTok Message Request Logic
  const isPending = activeConversation?.status === 'pending';
  const amIReceiver =
    (activeConversation?.receiver?._id || activeConversation?.receiver)?.toString() === currentUserId;
  const amIInitiator =
    (activeConversation?.initiator?._id || activeConversation?.initiator)?.toString() === currentUserId;

  const senderMessageCount =
    activeConversation?.senderMessageCount ||
    messages.filter(
      (m) => (m.sender?._id || m.sender?.id || m.sender)?.toString() === currentUserId
    ).length;
  const isSenderLimitReached = isPending && amIInitiator && senderMessageCount >= 5;

  // Split valid (non-self) conversations into Primary vs Requests
  const requestsConversations = useMemo(
    () =>
      validConversations.filter((c) => {
        const receiverId = (c.receiver?._id || c.receiver)?.toString();
        return c.status === 'pending' && receiverId === currentUserId;
      }),
    [validConversations, currentUserId]
  );

  const primaryConversations = useMemo(
    () =>
      validConversations.filter((c) => {
        const receiverId = (c.receiver?._id || c.receiver)?.toString();
        return c.status === 'accepted' || receiverId !== currentUserId;
      }),
    [validConversations, currentUserId]
  );

  // Apply WhatsApp-style Inbox Search & Filter Pills (All / Unread / Buying / Selling)
  const displayedConversations = useMemo(() => {
    const base = inboxTab === 'requests' ? requestsConversations : primaryConversations;
    const q = inboxSearch.trim().toLowerCase();

    return base.filter((conv) => {
      if (inboxFilter === 'unread') {
        const hasUnread = (conv.unreadCount || 0) > 0 || Boolean(conv.isMarkedUnread);
        if (!hasUnread) return false;
      } else if (inboxFilter === 'selling') {
        if (!isConvSeller(conv)) return false;
      } else if (inboxFilter === 'buying') {
        if (isConvSeller(conv)) return false;
      }

      if (!q) return true;
      const partner = getOtherParticipant(conv);
      const haystack = [
        partner?.name || '',
        conv.listing?.title || conv.listingSnapshot?.title || '',
        conv.lastMessage?.content || '',
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [
    inboxTab,
    requestsConversations,
    primaryConversations,
    inboxFilter,
    inboxSearch,
    isConvSeller,
    getOtherParticipant,
  ]);

  // Group the visible chats by person. One chat keeps today's row; 2 or more become one grouped row.
  // Order follows the sorted list, so pinned chats and the newest activity pull a group to the top.
  const inboxRows = useMemo(() => {
    const groups = new Map();
    const order = [];
    displayedConversations.forEach((conv) => {
      const pid = getConversationPartnerId(conv, currentUserId) || `conv_${conv._id}`;
      if (!groups.has(pid)) {
        groups.set(pid, []);
        order.push(pid);
      }
      groups.get(pid).push(conv);
    });
    return order.map((pid) => {
      const convs = groups.get(pid);
      return convs.length > 1
        ? { type: 'group', partnerId: pid, convs }
        : { type: 'single', partnerId: pid, conv: convs[0] };
    });
  }, [displayedConversations, currentUserId]);

  // All of one person's chats for the person view (both tabs, ignoring filters and search),
  // hiding requests this user declined, exactly like the Primary and Requests tabs do.
  const personConversations = useMemo(() => {
    if (!inboxPersonId) return [];
    return validConversations.filter((c) => {
      if (getConversationPartnerId(c, currentUserId) !== inboxPersonId) return false;
      const receiverId = (c.receiver?._id || c.receiver)?.toString();
      return !(c.status === 'declined' && receiverId === currentUserId);
    });
  }, [validConversations, inboxPersonId, currentUserId]);

  const personOpenConversations = useMemo(
    () => personConversations.filter((c) => !getListingPreview(c).closed),
    [personConversations]
  );
  const personClosedConversations = useMemo(
    () => personConversations.filter((c) => getListingPreview(c).closed),
    [personConversations]
  );
  const personPartner = personConversations[0] ? getOtherParticipant(personConversations[0]) : null;

  const openPersonView = useCallback((partnerId) => {
    if (!partnerId) return;
    setInboxPersonId(partnerId);
    setClosedItemsOpen(false);
  }, []);

  const closePersonView = useCallback(() => {
    setInboxPersonId(null);
    setClosedItemsOpen(false);
    personParamRef.current = null;
    if (searchParams.get('person')) {
      const next = new URLSearchParams(searchParams);
      next.delete('person');
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  // ---------- Conversation navigation (history-aware) ----------
  // Opening a chat adds ONE history entry (/messages?conversationId=<id>) so the phone/browser
  // Back button returns to the inbox instead of leaving /messages. Switching between chats
  // replaces that entry so history never fills up with duplicates.
  const openConversation = useCallback(
    (convId, { replace = false } = {}) => {
      if (!convId) return;
      const id = String(convId);
      setDraftConversation(null);
      setLoadingDraftListing(false);
      setActiveConvId(id);
      const current = new URLSearchParams(window.location.search);
      const currentId = current.get('conversationId');
      const hadCompose = Boolean(current.get('composeListing'));
      if (currentId === id && !hadCompose) return;
      current.delete('composeListing');
      current.set('conversationId', id);
      if (replace || currentId || hadCompose) {
        // Already inside a chat/compose entry: swap it in place and keep its "pushed" marker
        setSearchParams(current, { replace: true, state: window.history.state?.usr || null });
      } else {
        setSearchParams(current, { state: { obuyChatPushed: true } });
      }
    },
    [setSearchParams]
  );

  // In-app Back: ALWAYS return to the /messages inbox, never to the previous route
  const closeConversation = useCallback(() => {
    setActiveConvId(null);
    setDraftConversation(null);
    setLoadingDraftListing(false);
    const current = new URLSearchParams(window.location.search);
    if (!current.get('conversationId') && !current.get('composeListing')) return;
    if (window.history.state?.usr?.obuyChatPushed) {
      // We pushed this entry ourselves, so popping it lands exactly on the inbox
      navigate(-1);
    } else {
      // Deep link (notification, listing page): strip the param but stay on /messages
      current.delete('conversationId');
      current.delete('composeListing');
      setSearchParams(current, { replace: true });
    }
  }, [navigate, setSearchParams]);

  // Follow URL changes: browser Back/Forward and deep links opened while already on /messages
  const conversationParam = searchParams.get('conversationId');
  const lastConversationParamRef = useRef(conversationParam);
  useEffect(() => {
    const prev = lastConversationParamRef.current;
    lastConversationParamRef.current = conversationParam;
    if (prev === conversationParam) return;
    if (conversationParam) {
      setDraftConversation(null);
      setLoadingDraftListing(false);
      if (String(activeConvIdRef.current || '') !== conversationParam) setActiveConvId(conversationParam);
    } else if (prev && String(activeConvIdRef.current || '') === prev && !composeListingParam) {
      setActiveConvId(null);
    }
  }, [conversationParam, composeListingParam]);

  // Hydrate local draft thread from ?composeListing=<id> without creating a DB conversation until first send.
  // If an existing real conversation already exists for this listing, seamlessly open that instead.
  useEffect(() => {
    if (!composeListingParam || !user) {
      setLoadingDraftListing(false);
      return;
    }

    const existing = validConversations.find((c) => {
      const lid = (c.listing?._id || c.listing?.id || c.listing)?.toString();
      return lid && lid === String(composeListingParam);
    });
    if (existing) {
      openConversation(existing._id, { replace: true });
      return;
    }

    const expectedDraftId = `draft_${composeListingParam}`;
    if (String(activeConvIdRef.current || '') !== expectedDraftId) {
      setActiveConvId(expectedDraftId);
    }

    const currentDraftListingId = (
      draftConversationRef.current?.listing?._id || draftConversationRef.current?.listing?.id
    )?.toString();
    if (currentDraftListingId === String(composeListingParam)) {
      setLoadingDraftListing(false);
      return;
    }

    const stateListing = location.state?.composeListing;
    if (stateListing && String(stateListing._id) === String(composeListingParam)) {
      const built = buildDraftConversation(stateListing, user);
      if (built) {
        setDraftConversation(built);
        setLoadingDraftListing(false);
        return;
      }
    }

    let cancelled = false;
    setLoadingDraftListing(true);
    API.get(`/listings/${composeListingParam}`)
      .then((res) => {
        if (cancelled) return;
        const fetched = res.data?.listing;
        const built = buildDraftConversation(fetched, user);
        if (!built) {
          showToast('You cannot start a conversation on this listing.', 'info');
          closeConversation();
          return;
        }
        setDraftConversation(built);
      })
      .catch((err) => {
        if (cancelled) return;
        showToast(err.response?.data?.message || 'This listing is no longer available.', 'error');
        closeConversation();
      })
      .finally(() => {
        if (!cancelled) setLoadingDraftListing(false);
      });

    return () => {
      cancelled = true;
    };
  }, [composeListingParam, user, validConversations, location.state, openConversation, closeConversation, showToast]);

  // Promote a local draft thread to a real DB conversation on the user's first actual send
  const ensureRealConversation = useCallback(
    async (targetConvId) => {
      if (!targetConvId || !isDraftConvId(targetConvId)) {
        return targetConvId;
      }

      if (creatingConvPromiseRef.current) {
        return creatingConvPromiseRef.current;
      }

      const draft = draftConversationRef.current;
      const listingId =
        (draft?.listing?._id || draft?.listing?.id)?.toString() ||
        String(targetConvId).replace(/^draft_/, '');
      if (!listingId) {
        throw new Error('Could not find the listing for this chat.');
      }

      const promise = (async () => {
        const res = await API.post('/chat/conversations', { listingId });
        const realConv = res.data?.conversation;
        if (!res.data?.success || !realConv?._id) {
          throw new Error(res.data?.message || 'Could not start conversation.');
        }

        const realId = String(realConv._id);
        promotedConvIdRef.current = realId;
        promotedHadHistoryRef.current = Boolean(realConv.lastMessage);
        activeConvIdRef.current = realId;
        messagesConvIdRef.current = realId;
        lastConversationParamRef.current = realId;

        setDraftConversation(null);
        setLoadingDraftListing(false);
        setConversations((prev) => {
          const exists = prev.some((c) => String(c._id) === realId);
          const updated = exists
            ? prev.map((c) => (String(c._id) === realId ? { ...c, ...realConv } : c))
            : [realConv, ...prev];
          return sortConversations(updated);
        });
        setActiveConvId(realId);

        const nextParams = new URLSearchParams(window.location.search);
        nextParams.delete('composeListing');
        nextParams.set('conversationId', realId);
        setSearchParams(nextParams, { replace: true });

        return realId;
      })();

      creatingConvPromiseRef.current = promise;
      try {
        return await promise;
      } finally {
        if (creatingConvPromiseRef.current === promise) {
          creatingConvPromiseRef.current = null;
        }
      }
    },
    [setSearchParams]
  );

  // Follow ?person=<userId> when it changes (for example when coming from a profile)
  useEffect(() => {
    if (personParam) {
      personParamRef.current = personParam;
      setInboxPersonId(personParam);
      setClosedItemsOpen(false);
    }
  }, [personParam]);

  // Leave the person view once the fresh inbox shows no chats with that person
  useEffect(() => {
    if (inboxPersonId && inboxSynced && !loadingConvs && personConversations.length === 0) {
      closePersonView();
    }
  }, [inboxPersonId, inboxSynced, loadingConvs, personConversations.length, closePersonView]);

  // In-Chat Search Matches
  const inChatMatches = useMemo(() => {
    const q = inChatSearchQuery.trim().toLowerCase();
    if (!q) return [];
    return messages
      .filter((m) => !m.deletedForEveryone && m.content && m.content.toLowerCase().includes(q))
      .map((m) => String(m._id));
  }, [messages, inChatSearchQuery]);

  useEffect(() => {
    if (inChatMatches.length === 0) {
      if (inChatMatchIdx !== 0) setInChatMatchIdx(0);
    } else if (inChatMatchIdx >= inChatMatches.length) {
      setInChatMatchIdx(inChatMatches.length - 1);
    }
  }, [inChatMatches.length, inChatMatchIdx]);

  const navigateInChatMatch = (direction) => {
    if (inChatMatches.length === 0) return;
    const clampedCurrent = Math.min(inChatMatchIdx, inChatMatches.length - 1);
    const nextIdx =
      direction === 'prev'
        ? (clampedCurrent - 1 + inChatMatches.length) % inChatMatches.length
        : (clampedCurrent + 1) % inChatMatches.length;
    setInChatMatchIdx(nextIdx);
    jumpToMessage(inChatMatches[nextIdx]);
  };

  // Persist draft for a specific conversation
  const updateConversationDraft = useCallback((convId, text) => {
    if (!convId) return;
    setDrafts((prev) => {
      const next = { ...prev };
      if (text && text.trim()) {
        next[convId] = text;
      } else {
        delete next[convId];
      }
      saveDraftsMap(next);
      return next;
    });
  }, []);

  // Phase 1 & 2: Optimistic Instant Send + Edit + Reply + Retry
  const dispatchTextMessage = async (rawText, { retryTempId = null, customReplyTarget = undefined } = {}) => {
    const text = String(rawText || '').trim();
    if (
      !text ||
      !activeConvId ||
      !user ||
      isSelfConversation ||
      isSenderLimitReached ||
      isOtherUserBlocked ||
      activeConversation?.status === 'declined'
    ) {
      return;
    }

    const rawConvId = activeConvId;

    // 1. Inline Edit Mode
    if (editingMessage && !retryTempId) {
      const targetEdit = editingMessage;
      setEditingMessage(null);
      setMessageText('');
      updateConversationDraft(rawConvId, '');
      if (textareaRef.current) textareaRef.current.style.height = 'auto';

      // Optimistic edit update
      setMessages((prev) =>
        prev.map((m) =>
          m._id === targetEdit._id
            ? { ...m, content: text, editedAt: new Date().toISOString() }
            : m
        )
      );

      try {
        const res = await API.patch(`/chat/messages/${targetEdit._id}`, { content: text });
        if (res.data?.success && res.data.message) {
          if (String(activeConvIdRef.current || '') === String(rawConvId)) {
            setMessages((prev) =>
              prev.map((m) => (m._id === targetEdit._id ? res.data.message : m))
            );
          }
          setConversations((prev) =>
            prev.map((c) =>
              c.lastMessage?._id === targetEdit._id ? { ...c, lastMessage: res.data.message } : c
            )
          );
        }
      } catch (err) {
        // Rollback on error
        if (String(activeConvIdRef.current || '') === String(rawConvId)) {
          setMessages((prev) => prev.map((m) => (m._id === targetEdit._id ? targetEdit : m)));
        }
        showToast(err.response?.data?.message || 'Could not edit message.', 'error');
      }
      return;
    }

    let convId = rawConvId;
    if (isDraftConvId(rawConvId)) {
      try {
        convId = await ensureRealConversation(rawConvId);
      } catch (err) {
        showToast(err.response?.data?.message || err.message || 'Could not start conversation.', 'error');
        return;
      }
    }

    // 2. Optimistic Instant New Message (zero network wait!)
    const activeReply = customReplyTarget !== undefined ? customReplyTarget : replyTarget;
    const tempId = retryTempId || `temp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

    const optimisticReplyTo = activeReply
      ? {
          messageId: activeReply._id,
          senderId: activeReply.sender?._id || activeReply.sender?.id || activeReply.sender || null,
          senderName:
            (activeReply.sender?._id || activeReply.sender)?.toString() === currentUserId
              ? 'You'
              : activeReply.sender?.name || otherUser?.name || 'Member',
          content: getMessagePreview(activeReply).label.slice(0, 160),
          messageType: activeReply.messageType || 'text',
        }
      : undefined;

    const optimisticMsg = {
      _id: tempId,
      clientTempId: tempId,
      conversation: convId,
      sender: { _id: currentUserId, name: user.name, avatar: user.avatar || '' },
      content: text,
      messageType: 'text',
      replyTo: optimisticReplyTo,
      reactions: [],
      deliveredTo: [currentUserId],
      readBy: [currentUserId],
      createdAt: new Date().toISOString(),
      _optimisticStatus: 'sending',
      _retryReplyTarget: activeReply || null,
    };

    hapticTap();
    forceScrollNextRef.current = true;
    setUnreadDividerMsgId(null);

    if (!retryTempId) {
      setMessageText('');
      updateConversationDraft(rawConvId, '');
      if (convId !== rawConvId) updateConversationDraft(convId, '');
      setReplyTarget(null);
      if (textareaRef.current) {
        textareaRef.current.style.height = 'auto';
      }
      setMessages((prev) => [...prev, optimisticMsg]);
    } else {
      setMessages((prev) =>
        prev.map((m) =>
          m._id === retryTempId ? { ...m, _optimisticStatus: 'sending' } : m
        )
      );
    }

    // Immediately bump thread to top of inbox optimistically
    setConversations((prev) =>
      sortConversations(
        prev.map((c) =>
          c._id === convId
            ? { ...c, lastMessage: optimisticMsg, lastMessageAt: optimisticMsg.createdAt }
            : c
        )
      )
    );

    if (socketRef.current && convId && !isDraftConvId(convId)) {
      socketRef.current.emit('stop_typing', { conversationId: convId });
    }
    requestNotificationPermission();

    try {
      const payload = {
        content: text,
        clientTempId: tempId,
      };
      if (activeReply?._id && !String(activeReply._id).startsWith('temp_')) {
        payload.replyToId = activeReply._id;
      }

      const res = await API.post(`/chat/conversations/${convId}/messages`, payload);
      if (res.data?.success && res.data.message) {
        const realMsg = res.data.message;
        if (currentUserIdRef.current) {
          applyLiveMessageToCache(currentUserIdRef.current, { ...realMsg, conversation: convId });
        }
        if (String(activeConvIdRef.current || '') === String(convId)) {
          setMessages((prev) => {
            const hasTemp = prev.some((m) => m._id === tempId || m.clientTempId === tempId);
            const alreadyHasReal = prev.some((m) => m._id === realMsg._id);
            if (hasTemp && alreadyHasReal) {
              return prev.filter((m) => m._id !== tempId);
            }
            if (hasTemp) {
              return prev.map((m) => (m._id === tempId || m.clientTempId === tempId ? realMsg : m));
            }
            return alreadyHasReal ? prev : [...prev, realMsg];
          });
        }

        setConversations((prev) =>
          sortConversations(
            prev.map((c) =>
              c._id === convId
                ? {
                    ...c,
                    status: res.data.conversationStatus || c.status,
                    senderMessageCount: res.data.senderMessageCount ?? (c.senderMessageCount || 0) + 1,
                    lastMessage: realMsg,
                    lastMessageAt: realMsg.createdAt || new Date().toISOString(),
                  }
                : c
            )
          )
        );
      } else {
        throw new Error(res.data?.message || 'Failed to send message.');
      }
    } catch (err) {
      if (String(activeConvIdRef.current || '') === String(convId)) {
        setMessages((prev) =>
          prev.map((m) => (m._id === tempId ? { ...m, _optimisticStatus: 'failed' } : m))
        );
      }
      showToast(err.response?.data?.message || 'Failed to send message. Tap to retry.', 'error');
    }
  };

  const handleSendMessage = async (e) => {
    e?.preventDefault?.();
    await dispatchTextMessage(messageText);
  };

  const handleMessageInputChange = (e) => {
    const val = e.target.value;
    setMessageText(val);
    if (!editingMessage && activeConvId) {
      updateConversationDraft(activeConvId, val);
    }
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
      textareaRef.current.style.height = `${Math.min(textareaRef.current.scrollHeight, 120)}px`;
    }
    if (!socketRef.current || !activeConvId || isDraftConvId(activeConvId)) return;
    if (val.trim()) {
      socketRef.current.emit('typing', { conversationId: activeConvId, userName: user?.name });
      if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
      typingTimeoutRef.current = setTimeout(() => {
        socketRef.current?.emit('stop_typing', { conversationId: activeConvId });
      }, 1800);
    } else {
      socketRef.current.emit('stop_typing', { conversationId: activeConvId });
    }
  };

  // Desktop: Enter = send, Shift+Enter = newline. Mobile touch: Enter = newline cleanly.
  const handleComposerKeyDown = (e) => {
    if (e.key === 'Escape' && (replyTarget || editingMessage)) {
      const wasEditing = Boolean(editingMessage);
      setReplyTarget(null);
      setEditingMessage(null);
      if (wasEditing) {
        setMessageText(drafts[activeConvId] || '');
      }
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      const isDesktopPointer =
        typeof window !== 'undefined' &&
        window.matchMedia?.('(hover: hover) and (pointer: fine)').matches;
      if (isDesktopPointer) {
        e.preventDefault();
        if (messageText.trim()) {
          dispatchTextMessage(messageText);
        }
      }
    }
  };

  // Phase 2: Message Action Handlers (React, Reply, Copy, Edit, Delete, Voice Played)
  const handleToggleReaction = async (msg, emoji) => {
    if (!msg?._id || String(msg._id).startsWith('temp_')) return;
    const convId = String(msg.conversation?._id || msg.conversation || activeConvIdRef.current || '');
    hapticTap();

    // Optimistic reaction update
    setMessages((prev) =>
      prev.map((m) => {
        if (m._id !== msg._id) return m;
        const existing = Array.isArray(m.reactions) ? [...m.reactions] : [];
        const idx = existing.findIndex((r) => String(r.user?._id || r.user) === currentUserId);
        if (idx >= 0) {
          if (existing[idx].emoji === emoji) existing.splice(idx, 1);
          else existing[idx] = { ...existing[idx], emoji };
        } else {
          existing.push({ user: currentUserId, emoji });
        }
        return { ...m, reactions: existing };
      })
    );

    try {
      const res = await API.post(`/chat/messages/${msg._id}/react`, { emoji });
      if (res.data?.success && res.data.message && (!convId || String(activeConvIdRef.current || '') === convId)) {
        setMessages((prev) => prev.map((m) => (m._id === msg._id ? res.data.message : m)));
      }
    } catch {
      // Non-blocking fallback
    }
  };

  const handleStartReply = (msg) => {
    if (!msg || msg.deletedForEveryone) return;
    hapticTap();
    setEditingMessage(null);
    setReplyTarget(msg);
    textareaRef.current?.focus();
  };

  const handleStartEdit = (msg) => {
    if (!msg || msg.deletedForEveryone) return;
    hapticTap();
    setReplyTarget(null);
    setEditingMessage(msg);
    setMessageText(msg.content || '');
    requestAnimationFrame(() => {
      if (textareaRef.current) {
        textareaRef.current.focus();
        textareaRef.current.style.height = 'auto';
        textareaRef.current.style.height = `${Math.min(textareaRef.current.scrollHeight, 120)}px`;
      }
    });
  };

  const handleCopyMessageText = async (msg) => {
    if (!msg?.content) return;
    try {
      await navigator.clipboard.writeText(msg.content);
      showToast('Message copied.', 'success');
    } catch {
      showToast('Could not copy message.', 'error');
    }
  };

  const handleDeleteMessageForMe = async (msg) => {
    if (!msg?._id) return;
    const convId = String(msg.conversation?._id || msg.conversation || activeConvIdRef.current || '');
    const remainingForPreview =
      String(activeConvIdRef.current || '') === convId
        ? messages.filter((m) => m._id !== msg._id && !m._optimisticStatus)
        : [];
    const fallbackLastMsg = remainingForPreview.length > 0 ? remainingForPreview[remainingForPreview.length - 1] : null;
    try {
      const res = await API.delete(`/chat/messages/${msg._id}?scope=me`);
      if (res.data?.success) {
        if (!convId || String(activeConvIdRef.current || '') === convId) {
          setMessages((prev) => prev.filter((m) => m._id !== msg._id));
        }
        setConversations((prev) =>
          prev.map((c) =>
            String(c._id) === convId && c.lastMessage?._id === msg._id
              ? { ...c, lastMessage: fallbackLastMsg }
              : c
          )
        );
        showToast('Message removed for you.', 'info');
      }
    } catch (err) {
      showToast(err.response?.data?.message || 'Failed to delete message.', 'error');
    }
  };

  const handleDeleteMessageForEveryone = async (msg) => {
    if (!msg?._id) return;
    const convId = String(msg.conversation?._id || msg.conversation || activeConvIdRef.current || '');
    try {
      const res = await API.delete(`/chat/messages/${msg._id}?scope=everyone`);
      if (res.data?.success && res.data.message) {
        if (!convId || String(activeConvIdRef.current || '') === convId) {
          setMessages((prev) => prev.map((m) => (m._id === msg._id ? res.data.message : m)));
        }
        setConversations((prev) =>
          prev.map((c) =>
            c.lastMessage?._id === msg._id ? { ...c, lastMessage: res.data.message } : c
          )
        );
        showToast('Message unsent for everyone.', 'info');
      }
    } catch (err) {
      showToast(err.response?.data?.message || 'Failed to unsend message.', 'error');
    }
  };

  const handleMarkVoicePlayed = useCallback(async (messageId) => {
    const id = typeof messageId === 'string' ? messageId : messageId?._id;
    if (!id || String(id).startsWith('temp_')) return;
    const convId = String(activeConvIdRef.current || '');
    try {
      const res = await API.patch(`/chat/messages/${id}/played`);
      if (res.data?.success && res.data.message) {
        const msgConvId = String(res.data.message.conversation?._id || res.data.message.conversation || convId);
        if (!msgConvId || String(activeConvIdRef.current || '') === msgConvId) {
          setMessages((prev) => prev.map((m) => (m._id === id ? res.data.message : m)));
        }
      }
    } catch {
      // Ignore silent playback ack error
    }
  }, []);

  // Phase 1: Pin & Mark-as-Unread Handlers (Inbox Action Sheet)
  const handleTogglePinChat = async (conv) => {
    if (!conv?._id || isDraftConvId(conv._id)) return;
    setChatActionSheetConv(null);
    hapticTap();
    const nextPinned = !conv.isPinned;

    // Optimistic update for instant WhatsApp responsiveness
    setConversations((prev) =>
      sortConversations(
        prev.map((c) => (c._id === conv._id ? { ...c, isPinned: nextPinned } : c))
      )
    );

    try {
      const res = await API.patch(`/chat/conversations/${conv._id}/pin`, { pinned: nextPinned });
      if (res.data?.success) {
        setConversations((prev) =>
          sortConversations(
            prev.map((c) =>
              c._id === conv._id ? { ...c, isPinned: res.data.isPinned } : c
            )
          )
        );
        showToast(res.data.isPinned ? 'Chat pinned to top.' : 'Chat unpinned.', 'info');
      }
    } catch {
      // Rollback on error
      setConversations((prev) =>
        sortConversations(
          prev.map((c) => (c._id === conv._id ? { ...c, isPinned: !nextPinned } : c))
        )
      );
      showToast('Failed to update pin.', 'error');
    }
  };

  const handleToggleMarkUnread = async (conv) => {
    if (!conv?._id || isDraftConvId(conv._id)) return;
    setChatActionSheetConv(null);
    hapticTap();
    const currentlyUnread = (conv.unreadCount || 0) > 0 || Boolean(conv.isMarkedUnread);
    try {
      const res = await API.patch(`/chat/conversations/${conv._id}/unread`, {
        unread: !currentlyUnread,
      });
      if (res.data?.success) {
        setConversations((prev) =>
          prev.map((c) =>
            c._id === conv._id
              ? {
                  ...c,
                  isMarkedUnread: res.data.isMarkedUnread,
                  unreadCount: res.data.isMarkedUnread ? c.unreadCount || 0 : 0,
                }
              : c
          )
        );
        refreshUnreadCount();
        showToast(res.data.isMarkedUnread ? 'Marked as unread.' : 'Marked as read.', 'info');
      }
    } catch {
      showToast('Failed to update read status.', 'error');
    }
  };

  // Bubble Touch Handlers: Swipe-Right to Reply + Long-Press for Actions
  const cancelMsgLongPress = () => {
    if (msgLongPressTimerRef.current) {
      clearTimeout(msgLongPressTimerRef.current);
      msgLongPressTimerRef.current = null;
    }
  };

  const handleBubbleTouchStart = (e, msg) => {
    if (msg.messageType === 'system') return;
    const touch = e.touches?.[0];
    if (!touch) return;
    msgTouchOriginRef.current = {
      x: touch.clientX,
      y: touch.clientY,
      msg,
      lockedHorizontal: false,
    };
    cancelMsgLongPress();
    msgLongPressTimerRef.current = setTimeout(() => {
      hapticLongPress();
      setActiveMessageAction(msg);
      setSwipingMsgId(null);
      setSwipeOffset(0);
    }, 460);
  };

  const handleBubbleTouchMove = (e, msg) => {
    const touch = e.touches?.[0];
    const origin = msgTouchOriginRef.current;
    if (!touch || !origin.msg || origin.msg._id !== msg._id) return;

    const dx = touch.clientX - origin.x;
    const dy = touch.clientY - origin.y;

    if (Math.abs(dx) > 8 || Math.abs(dy) > 8) {
      cancelMsgLongPress();
    }

    if (msg.deletedForEveryone) return;

    // Engage horizontal swipe-right-to-reply only when clearly moving right
    if (!origin.lockedHorizontal) {
      if (dx > 14 && Math.abs(dx) > Math.abs(dy) * 1.4) {
        origin.lockedHorizontal = true;
        setSwipingMsgId(msg._id);
      } else {
        return;
      }
    }

    const clamped = Math.max(0, Math.min(64, dx));
    setSwipeOffset(clamped);
  };

  const handleBubbleTouchEnd = (msg) => {
    cancelMsgLongPress();
    if (swipingMsgId === msg._id && swipeOffset >= 46) {
      handleStartReply(msg);
    }
    setSwipingMsgId(null);
    setSwipeOffset(0);
    msgTouchOriginRef.current = { x: 0, y: 0, msg: null, lockedHorizontal: false };
  };

  // Screen Wake Lock helpers (keeps phone screen awake while recording voice notes)
  const acquireWakeLock = async () => {
    try {
      if (typeof navigator !== 'undefined' && 'wakeLock' in navigator && !wakeLockRef.current) {
        wakeLockRef.current = await navigator.wakeLock.request('screen');
        wakeLockRef.current.addEventListener?.('release', () => {
          wakeLockRef.current = null;
        });
      }
    } catch {
      // Non-blocking if Wake Lock is unsupported or battery saver blocks it
    }
  };

  const releaseWakeLock = () => {
    if (wakeLockRef.current) {
      wakeLockRef.current.release().catch(() => {});
      wakeLockRef.current = null;
    }
  };

  // Phase 3: WhatsApp-Style Voice Recording Handlers (Live Waveform + Pause/Resume + Preview + Optimistic Upload)
  const stopWaveformAnalyser = () => {
    if (analyserIntervalRef.current) {
      clearInterval(analyserIntervalRef.current);
      analyserIntervalRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
  };

  const cleanupRecording = () => {
    releaseWakeLock();
    stopWaveformAnalyser();
    if (recordingTimerRef.current) {
      clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = null;
    }
    if (recordingStreamRef.current) {
      recordingStreamRef.current.getTracks().forEach((t) => {
        t.onmute = null;
        t.onunmute = null;
        t.onended = null;
        t.stop();
      });
      recordingStreamRef.current = null;
    }
    // Recording finished: return the iOS audio session to playback so voice notes play out loud
    setAudioSessionType(AUDIO_SESSION_PLAYBACK);
    const stopConvId = recordingConvIdRef.current || activeConvIdRef.current;
    if (socketRef.current && stopConvId && !isDraftConvId(stopConvId)) {
      socketRef.current.emit('stop_recording_voice', { conversationId: stopConvId });
    }
    recordingConvIdRef.current = null;
    mediaRecorderRef.current = null;
    audioChunksRef.current = [];
    recordingSecondsRef.current = 0;
    allWaveformSamplesRef.current = [];
    setIsRecording(false);
    setIsRecordingPaused(false);
    setRecordingSeconds(0);
    setLiveWaveform([]);
  };

  const uploadAndSendVoiceBlob = async ({ blob, duration, mimeType, waveform, convId: explicitConvId }) => {
    const rawConvId = explicitConvId || activeConvIdRef.current;
    if (!rawConvId || !blob) return;

    let convId = rawConvId;
    if (isDraftConvId(rawConvId)) {
      setUploadingVoice(true);
      try {
        convId = await ensureRealConversation(rawConvId);
      } catch (err) {
        setUploadingVoice(false);
        showToast(err.response?.data?.message || err.message || 'Could not start conversation.', 'error');
        return;
      }
    }

    const tempId = `temp_voice_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const localBlobUrl = URL.createObjectURL(blob);
    const activeReply = String(activeConvIdRef.current || '') === String(convId) ? replyTarget : null;
    const normWaveform = normalizeWaveformBars(waveform, tempId, 28);

    const optimisticVoiceMsg = {
      _id: tempId,
      clientTempId: tempId,
      conversation: convId,
      sender: { _id: currentUserId, name: user.name, avatar: user.avatar || '' },
      content: `Voice message (${formatVoiceDuration(duration)})`,
      messageType: 'voice',
      voice: {
        url: localBlobUrl,
        duration,
        mimeType,
        waveform: normWaveform,
        playedBy: [],
      },
      replyTo: activeReply
        ? {
            messageId: activeReply._id,
            senderId: activeReply.sender?._id || activeReply.sender || null,
            senderName: activeReply.sender?.name || 'Member',
            content: getMessagePreview(activeReply).label.slice(0, 160),
            messageType: activeReply.messageType || 'text',
          }
        : undefined,
      deliveredTo: [currentUserId],
      readBy: [currentUserId],
      createdAt: new Date().toISOString(),
      _optimisticStatus: 'sending',
    };

    if (String(activeConvIdRef.current || '') === String(convId)) {
      forceScrollNextRef.current = true;
      setReplyTarget(null);
      setMessages((prev) => [...prev, optimisticVoiceMsg]);
    }
    setConversations((prev) =>
      sortConversations(
        prev.map((c) =>
          c._id === convId
            ? { ...c, lastMessage: optimisticVoiceMsg, lastMessageAt: optimisticVoiceMsg.createdAt }
            : c
        )
      )
    );

    setUploadingVoice(true);
    try {
      const ext = mimeType.includes('mp4') ? 'm4a' : mimeType.includes('ogg') ? 'ogg' : 'webm';
      const formData = new FormData();
      formData.append('audio', blob, `voice.${ext}`);
      formData.append('duration', String(duration));

      const upRes = await API.post('/upload/audio', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });

      if (upRes.data?.success && upRes.data.audio?.url) {
        const msgPayload = {
          messageType: 'voice',
          clientTempId: tempId,
          voice: {
            url: upRes.data.audio.url,
            duration: upRes.data.audio.duration || duration,
            mimeType: upRes.data.audio.mimeType || mimeType,
            waveform: normWaveform,
          },
        };
        if (activeReply?._id && !String(activeReply._id).startsWith('temp_')) {
          msgPayload.replyToId = activeReply._id;
        }

        const msgRes = await API.post(`/chat/conversations/${convId}/messages`, msgPayload);
        if (!msgRes.data?.success || !msgRes.data.message) {
          throw new Error(msgRes.data?.message || 'Failed to save voice message.');
        }

        // Sender side: download the final server MP3 right away so playback is local and instant
        const finalVoiceUrl = msgRes.data.message.voice?.url || upRes.data.audio.url;
        prefetchVoiceNote(finalVoiceUrl, { priority: 'high' });
        const realMsg = msgRes.data.message;
        if (currentUserIdRef.current) {
          applyLiveMessageToCache(currentUserIdRef.current, { ...realMsg, conversation: convId });
        }
        if (String(activeConvIdRef.current || '') === String(convId)) {
          setMessages((prev) => {
            const hasTemp = prev.some((m) => m._id === tempId || m.clientTempId === tempId);
            const alreadyReal = prev.some((m) => m._id === realMsg._id);
            if (hasTemp && alreadyReal) return prev.filter((m) => m._id !== tempId);
            if (hasTemp) return prev.map((m) => (m._id === tempId || m.clientTempId === tempId ? realMsg : m));
            return alreadyReal ? prev : [...prev, realMsg];
          });
        }
        setConversations((prev) =>
          sortConversations(
            prev.map((c) =>
              c._id === convId
                ? {
                    ...c,
                    status: msgRes.data.conversationStatus || c.status,
                    senderMessageCount: msgRes.data.senderMessageCount ?? (c.senderMessageCount || 0) + 1,
                    lastMessage: realMsg,
                    lastMessageAt: realMsg.createdAt || new Date().toISOString(),
                  }
                : c
            )
          )
        );
        // Grace delay so any immediate play tap finishes cleanly before blob URL cleanup
        setTimeout(() => URL.revokeObjectURL(localBlobUrl), 5000);
      } else {
        throw new Error('Failed to upload voice note.');
      }
    } catch (err) {
      if (String(activeConvIdRef.current || '') === String(convId)) {
        setMessages((prev) => prev.filter((m) => m._id !== tempId));
      }
      URL.revokeObjectURL(localBlobUrl);
      showToast(err.response?.data?.message || err.message || 'Failed to send voice message.', 'error');
    } finally {
      setUploadingVoice(false);
    }
  };

  const isIOSWebKit = () =>
    typeof navigator !== 'undefined' &&
    (/iPad|iPhone|iPod/.test(navigator.userAgent || '') ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));

  const startVoiceRecording = async () => {
    if (
      !activeConvId ||
      !user ||
      isSelfConversation ||
      isSenderLimitReached ||
      isOtherUserBlocked ||
      activeConversation?.status === 'declined' ||
      uploadingVoice
    ) {
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      showToast('Voice recording is not supported in this browser.', 'error');
      return;
    }

    const targetConvId = activeConvId;

    const micStatus = await ensurePermission('microphone', {
      customReason:
        'Allow microphone access so you can record and send quick voice notes inside this conversation.',
    });
    if (micStatus !== 'granted') return;
    if (String(activeConvIdRef.current || '') !== String(targetConvId)) return;

    try {
      setRecordedPreview(null);
      setPreviewPlaying(false);

      // Ask iOS Safari to use the record-capable audio session while capturing
      setAudioSessionType(AUDIO_SESSION_RECORD);

      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (String(activeConvIdRef.current || '') !== String(targetConvId)) {
        stream.getTracks().forEach((t) => t.stop());
        setAudioSessionType(AUDIO_SESSION_PLAYBACK);
        return;
      }
      recordingStreamRef.current = stream;
      recordingConvIdRef.current = targetConvId;

      // Microphone health tracking (muted hardware mic, unplugged device, recorder crash)
      const audioTrack = stream.getAudioTracks()[0];
      if (!audioTrack || audioTrack.readyState !== 'live') {
        cleanupRecording();
        showToast('Your microphone is not available. Please check that it is connected and not blocked, then try again.', 'error');
        return;
      }
      const micHealth = { everActive: !audioTrack.muted, endedUnexpectedly: false, recorderError: false };
      micHealthRef.current = micHealth;
      audioTrack.onunmute = () => {
        micHealth.everActive = true;
      };
      audioTrack.onmute = () => {
        // Some browsers briefly report muted before audio starts flowing; only "never active" matters
      };
      audioTrack.onended = () => {
        const rec = mediaRecorderRef.current;
        if (rec && rec.state !== 'inactive') {
          micHealth.endedUnexpectedly = true;
        }
      };

      acquireWakeLock();

      allWaveformSamplesRef.current = [];
      const runningOnIOS = isIOSWebKit();

      // Avoid attaching a second AudioContext to the active mic stream on iOS WebKit
      // (can conflict with MediaRecorder / mute subsequent speaker playback on iPhone)
      if (runningOnIOS) {
        let tick = 0;
        analyserIntervalRef.current = setInterval(() => {
          if (mediaRecorderRef.current?.state === 'paused') return;
          tick += 1;
          const level = Math.round((0.28 + Math.abs(Math.sin(tick * 0.65)) * 0.52) * 100) / 100;
          allWaveformSamplesRef.current.push(level);
          setLiveWaveform((prev) => [...prev.slice(-27), level]);
        }, 110);
      } else {
        try {
          const AudioCtx = window.AudioContext || window.webkitAudioContext;
          if (AudioCtx) {
            const ctx = new AudioCtx();
            audioCtxRef.current = ctx;
            const source = ctx.createMediaStreamSource(stream);
            const analyser = ctx.createAnalyser();
            analyser.fftSize = 128;
            source.connect(analyser);
            const dataArray = new Uint8Array(analyser.frequencyBinCount);

            analyserIntervalRef.current = setInterval(() => {
              if (mediaRecorderRef.current?.state === 'paused') return;
              analyser.getByteTimeDomainData(dataArray);
              let sumSquares = 0;
              for (let i = 0; i < dataArray.length; i++) {
                const norm = (dataArray[i] - 128) / 128;
                sumSquares += norm * norm;
              }
              const rms = Math.sqrt(sumSquares / dataArray.length);
              const level = Math.max(0.14, Math.min(1, rms * 3.8));
              allWaveformSamplesRef.current.push(level);
              setLiveWaveform((prev) => [...prev.slice(-27), level]);
            }, 85);
          }
        } catch {
          // Non-blocking if Web Audio analyser is unavailable
        }
      }

      const preferredMimes = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'];
      const supportedMime = preferredMimes.find((m) => MediaRecorder.isTypeSupported?.(m)) || '';
      const recorder = supportedMime
        ? new MediaRecorder(stream, { mimeType: supportedMime })
        : new MediaRecorder(stream);

      audioChunksRef.current = [];
      recordingActionRef.current = 'cancel';
      recordingSecondsRef.current = 0;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          audioChunksRef.current.push(ev.data);
        }
      };

      recorder.onerror = () => {
        micHealth.recorderError = true;
        recordingActionRef.current = 'cancel';
        if (recorder.state !== 'inactive') {
          try {
            recorder.stop();
          } catch {
            cleanupRecording();
          }
        } else {
          cleanupRecording();
        }
        showToast('Recording failed because of a microphone error. Please try again.', 'error');
      };

      recorder.onstop = async () => {
        const action = recordingActionRef.current;
        const chunks = [...audioChunksRef.current];
        const mimeType = (recorder.mimeType || supportedMime || 'audio/webm').split(';')[0];
        const elapsedSec = Math.max(1, recordingSecondsRef.current || 1);
        const capturedSamples = [...allWaveformSamplesRef.current];
        const health = micHealthRef.current || micHealth;
        // Read the mute flag before cleanup stops the track
        const micNeverActive = !health.everActive && audioTrack.muted === true;
        cleanupRecording();

        if (health.recorderError) return;
        if (action === 'cancel') return;
        if (String(activeConvIdRef.current || '') !== String(targetConvId)) return;

        if (health.endedUnexpectedly || micNeverActive) {
          showToast('Your microphone stopped or was muted during recording. Please check your microphone and try again.', 'error');
          return;
        }

        if (chunks.length === 0) {
          showToast('No audio was captured. Please check your microphone and try again.', 'error');
          return;
        }

        const blob = new Blob(chunks, { type: mimeType });
        if (blob.size === 0) {
          showToast('No audio was captured. Please check your microphone and try again.', 'error');
          return;
        }
        if (blob.size < 300) {
          showToast('Voice note was too short.', 'info');
          return;
        }

        const waveform = normalizeWaveformBars(capturedSamples, `${Date.now()}`, 28);

        if (action === 'preview') {
          const previewUrl = URL.createObjectURL(blob);
          setRecordedPreview({
            blob,
            url: previewUrl,
            duration: elapsedSec,
            mimeType,
            waveform,
            convId: targetConvId,
          });
          setPreviewPlaying(false);
          return;
        }

        await uploadAndSendVoiceBlob({ blob, duration: elapsedSec, mimeType, waveform, convId: targetConvId });
      };

      mediaRecorderRef.current = recorder;
      if (supportedMime.includes('mp4')) {
        recorder.start();
      } else {
        recorder.start(250);
      }

      if (socketRef.current && targetConvId && !isDraftConvId(targetConvId)) {
        socketRef.current.emit('recording_voice', { conversationId: targetConvId, userName: user?.name });
      }

      hapticMedium();
      setIsRecording(true);
      setIsRecordingPaused(false);
      setRecordingSeconds(0);
      setLiveWaveform([]);
      recordingTimerRef.current = setInterval(() => {
        if (mediaRecorderRef.current?.state === 'paused') return;
        recordingSecondsRef.current += 1;
        setRecordingSeconds(recordingSecondsRef.current);
        if (recordingSecondsRef.current >= 180) {
          stopAndSendRecording();
        }
      }, 1000);
    } catch (err) {
      cleanupRecording();
      if (err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError') {
        openRecoveryGuide('microphone');
      } else {
        showToast('Could not start voice recording. Check that no other app is using your microphone.', 'error');
      }
    }
  };

  const togglePauseRecording = () => {
    const rec = mediaRecorderRef.current;
    if (!rec) return;
    hapticTap();
    // On iOS WebKit, MediaRecorder.pause() can produce choppy/silent MP4 chunks; move smoothly to preview instead
    if (isIOSWebKit()) {
      stopAndPreviewRecording();
      return;
    }
    const targetConvId = recordingConvIdRef.current || activeConvId;
    if (rec.state === 'recording' && typeof rec.pause === 'function') {
      rec.pause();
      setIsRecordingPaused(true);
      if (socketRef.current && targetConvId && !isDraftConvId(targetConvId)) {
        socketRef.current.emit('stop_recording_voice', { conversationId: targetConvId });
      }
    } else if (rec.state === 'paused' && typeof rec.resume === 'function') {
      rec.resume();
      setIsRecordingPaused(false);
      if (socketRef.current && targetConvId && !isDraftConvId(targetConvId)) {
        socketRef.current.emit('recording_voice', { conversationId: targetConvId, userName: user?.name });
      }
    } else {
      stopAndPreviewRecording();
    }
  };

  const stopAndPreviewRecording = () => {
    hapticTap();
    recordingActionRef.current = 'preview';
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    } else {
      cleanupRecording();
    }
  };

  const cancelVoiceRecording = () => {
    hapticTap();
    recordingActionRef.current = 'cancel';
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    } else {
      cleanupRecording();
    }
  };

  const stopAndSendRecording = () => {
    hapticSuccess();
    recordingActionRef.current = 'send';
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    } else {
      cleanupRecording();
    }
  };

  const handleSendRecordedPreview = async () => {
    if (!recordedPreview) return;
    hapticSuccess();
    const pending = recordedPreview;
    setRecordedPreview(null);
    setPreviewPlaying(false);
    await uploadAndSendVoiceBlob(pending);
  };

  const togglePreviewPlayback = () => {
    const el = previewAudioRef.current;
    if (!el) return;
    if (el.paused) {
      el.play().catch(() => {});
      setPreviewPlaying(true);
    } else {
      el.pause();
      setPreviewPlaying(false);
    }
  };

 // Submit In-Chat Price Offer
 const handleMakeOffer = async (e) => {
 e.preventDefault();
 if (!offerAmount || Number(offerAmount) <= 0 || !activeConvId || isSelfConversation) return;
 const rawConvId = activeConvId;

 setOfferSubmitting(true);
 try {
 const convId = isDraftConvId(rawConvId) ? await ensureRealConversation(rawConvId) : rawConvId;
 const res = await API.post(`/chat/conversations/${convId}/messages`, {
 messageType: 'offer',
 offer: {
 amount: Number(offerAmount),
 note: offerNote.trim(),
 },
 });

 if (res.data?.success && res.data.message) {
 const realMsg = res.data.message;
 if (currentUserIdRef.current) {
 applyLiveMessageToCache(currentUserIdRef.current, { ...realMsg, conversation: convId });
 }
 if (String(activeConvIdRef.current || '') === String(convId)) {
 setMessages((prev) => {
 if (prev.some((m) => m._id === realMsg._id)) return prev;
 return [...prev, realMsg];
 });
 }
 setConversations((prev) =>
 sortConversations(
 prev.map((c) =>
 String(c._id) === String(convId)
 ? {
 ...c,
 status: res.data.conversationStatus || c.status,
 senderMessageCount: res.data.senderMessageCount ?? (c.senderMessageCount || 0) + 1,
 lastMessage: realMsg,
 lastMessageAt: realMsg.createdAt || new Date().toISOString(),
 }
 : c
 )
 )
 );
 setMakeOfferModalOpen(false);
 setOfferAmount('');
 setOfferNote('');
 if (realMsg.offer?.status === 'declined') {
 showToast('Offer was automatically declined (below seller minimum).', 'error');
 }
 }
 } catch (err) {
 showToast(err.response?.data?.message || err.message || 'Failed to send offer.', 'error');
 } finally {
 setOfferSubmitting(false);
 }
 };

 // Smart Geo-AI Safe Meetup Spot Fetcher (with request-id cancellation so closing/re-searching never races)
 const fetchSmartSafeSpots = async (customCity = '') => {
 const reqId = (meetupFetchReqIdRef.current += 1);
 const isCurrent = () => meetupFetchReqIdRef.current === reqId && meetupModalOpenRef.current;

 setLoadingSmartSpots(true);
 const listingId = activeConversation?.listing?._id;
 const fallbackCity = customCity || activeConversation?.listing?.location?.city || user?.location?.city || 'Lagos';

 const callApi = async (coords = null) => {
 try {
 const payload = {
 listingId,
 city: fallbackCity,
 lat: coords?.latitude || null,
 lng: coords?.longitude || null,
 };
 const res = await API.post('/chat/suggest-safe-spots', payload);
 if (isCurrent() && res.data?.success && res.data.spots) {
 setSmartSpots(res.data.spots);
 }
 } catch (err) {
 if (isCurrent()) console.error('Failed to load smart safe spots:', err);
 } finally {
 if (isCurrent()) setLoadingSmartSpots(false);
 }
 };

 if (customCity) {
 setLocationStatus('manual');
 await callApi();
 return;
 }

 if (navigator.geolocation) {
 setLocationStatus('detecting');
 navigator.geolocation.getCurrentPosition(
 (pos) => {
 if (!isCurrent()) return;
 setLocationStatus('gps');
 callApi(pos.coords);
 },
 (err) => {
 if (!isCurrent()) return;
 setLocationStatus(err?.code === 1 ? 'denied' : 'fallback');
 callApi();
 },
 { timeout: 7000 }
 );
 } else {
 setLocationStatus('fallback');
 await callApi();
 }
 };

 // Submit In-Chat Safe Meetup Proposal
 const handleSendMeetupProposal = async (spot) => {
 if (!activeConvId || isSelfConversation) return;
 const rawConvId = activeConvId;

 setMeetupSubmitting(true);
 try {
 const convId = isDraftConvId(rawConvId) ? await ensureRealConversation(rawConvId) : rawConvId;
 const res = await API.post(`/chat/conversations/${convId}/messages`, {
 messageType: 'meetup_proposal',
 meetup: {
 spotName: spot.name,
 spotType: spot.locationType,
 address: spot.address,
 spaceTag: spot.spaceTag,
 plainDescription: spot.plainDescription,
 mapUrl: spot.mapUrl,
 distance: spot.distance,
 lat: spot.lat,
 lng: spot.lng,
 ...(meetupWhen && !Number.isNaN(new Date(meetupWhen).getTime())
 ? { scheduledFor: new Date(meetupWhen).toISOString() }
 : {}),
 },
 });

 if (res.data?.success && res.data.message) {
 const realMsg = res.data.message;
 if (currentUserIdRef.current) {
 applyLiveMessageToCache(currentUserIdRef.current, { ...realMsg, conversation: convId });
 }
 if (String(activeConvIdRef.current || '') === String(convId)) {
 setMessages((prev) => {
 if (prev.some((m) => m._id === realMsg._id)) return prev;
 return [...prev, realMsg];
 });
 }
 setConversations((prev) =>
 sortConversations(
 prev.map((c) =>
 String(c._id) === String(convId)
 ? {
 ...c,
 status: res.data.conversationStatus || c.status,
 senderMessageCount: res.data.senderMessageCount ?? (c.senderMessageCount || 0) + 1,
 lastMessage: realMsg,
 lastMessageAt: realMsg.createdAt || new Date().toISOString(),
 }
 : c
 )
 )
 );
 setMeetupModalOpen(false);
 setMeetupWhen('');
 }
 } catch (err) {
 showToast(err.response?.data?.message || err.message || 'Failed to send meetup proposal.', 'error');
 } finally {
 setMeetupSubmitting(false);
 }
 };

 // Share an oBuy-vetted Logistics Partner card directly into the active chat
 const handleShareLogisticsToChat = async (partner) => {
 if (!partner?._id || !activeConvId || isSelfConversation || sharingLogistics) return;
 const rawConvId = activeConvId;
 setSharingLogistics(true);
 try {
 const convId = isDraftConvId(rawConvId) ? await ensureRealConversation(rawConvId) : rawConvId;
 const res = await API.post(`/chat/conversations/${convId}/messages`, {
 messageType: 'logistics_card',
 partnerId: partner._id,
 });
 if (res.data?.success && res.data.message) {
 const realMsg = res.data.message;
 if (currentUserIdRef.current) {
 applyLiveMessageToCache(currentUserIdRef.current, { ...realMsg, conversation: convId });
 }
 if (String(activeConvIdRef.current || '') === String(convId)) {
 setMessages((prev) => {
 if (prev.some((m) => m._id === realMsg._id)) return prev;
 return [...prev, realMsg];
 });
 }
 setConversations((prev) =>
 sortConversations(
 prev.map((c) =>
 String(c._id) === String(convId)
 ? {
 ...c,
 status: res.data.conversationStatus || c.status,
 senderMessageCount: res.data.senderMessageCount ?? (c.senderMessageCount || 0) + 1,
 lastMessage: realMsg,
 lastMessageAt: realMsg.createdAt || new Date().toISOString(),
 }
 : c
 )
 )
 );
 setLogisticsSheetOpen(false);
 showToast(`Shared ${partner.name} to chat.`, 'success');
 }
 } catch (err) {
 showToast(err.response?.data?.message || err.message || 'Failed to share logistics agent.', 'error');
 } finally {
 setSharingLogistics(false);
 }
 };

 // Accept / decline, check-in: swap in the updated card and append the system pill once
 const applyMeetupResult = (data, convId) => {
 if (!data?.message?._id) return;
 if (convId && String(activeConvIdRef.current || '') !== String(convId)) return;
 setMessages((prev) => {
 let next = prev.map((m) => (m._id === data.message._id ? data.message : m));
 if (data.systemMessage?._id && !next.some((m) => m._id === data.systemMessage._id)) {
 next = [...next, data.systemMessage];
 }
 return next;
 });
 };

 const handleRespondMeetup = async (msg, action) => {
 if (!msg?._id || meetupBusyId) return;
 const convId = String(msg.conversation?._id || msg.conversation || activeConvIdRef.current || '');
 setMeetupBusyId(msg._id);
 try {
 const res = await API.patch(`/chat/messages/${msg._id}/meetup`, { action });
 if (res.data?.success) {
 applyMeetupResult(res.data, convId);
 if (action === 'accept') hapticSuccess();
 }
 } catch (err) {
 showToast(err.response?.data?.message || 'Could not update this meetup.', 'error');
 } finally {
 setMeetupBusyId(null);
 }
 };

 const handleMeetupArrived = async (msg) => {
 if (!msg?._id || meetupBusyId) return;
 const convId = String(msg.conversation?._id || msg.conversation || activeConvIdRef.current || '');
 setMeetupBusyId(msg._id);
 try {
 const res = await API.post(`/chat/messages/${msg._id}/arrived`);
 if (res.data?.success) {
 applyMeetupResult(res.data, convId);
 hapticSuccess();
 showToast(`${otherUser?.name?.split(' ')[0] || 'They'} can see that you have arrived.`, 'success');
 }
 } catch (err) {
 showToast(err.response?.data?.message || 'Could not check you in.', 'error');
 } finally {
 setMeetupBusyId(null);
 }
 };

 const buildMeetupSummary = (msg) => {
 const meetup = msg?.meetup || {};
 const role = isConvSeller(activeConversation) ? 'buyer' : 'seller';
 const title = activeConversation?.listing?.title || 'an item';
 const spot = [meetup.spotName, meetup.address].filter(Boolean).join(', ') || 'a public spot';
 const when = formatMeetupTime(meetup.scheduledFor);
 const link = activeListingId ? `${SITE_URL}/listing/${activeListingId}` : SITE_URL;
 return `I am meeting a ${role} from oBuy for ${title} at ${spot}${when ? ` (${when})` : ''}. Link: ${link}`;
 };

 const handleNativeShareMeetup = async (msg) => {
 const text = buildMeetupSummary(msg);
 try {
 await navigator.share({ title: 'My oBuy meetup', text });
 setShareMeetupMsg(null);
 } catch (err) {
 if (err?.name !== 'AbortError') showToast('Sharing is not available here. Try WhatsApp or Copy.', 'info');
 }
 };

 const handleCopyMeetup = async (msg) => {
 const text = buildMeetupSummary(msg);
 try {
 await navigator.clipboard.writeText(text);
 showToast('Meetup details copied.', 'success');
 setShareMeetupMsg(null);
 } catch {
 showToast('Could not copy. Long-press the text to copy it.', 'error');
 }
 };

 const dismissFollowUp = (messageId) => {
 setDismissedFollowUps((prev) => {
 const next = [...prev.filter((id) => id !== messageId), messageId].slice(-50);
 try {
 localStorage.setItem(MEETUP_FOLLOW_UP_DISMISSED_KEY, JSON.stringify(next));
 } catch {
 // ignore storage errors
 }
 return next;
 });
 };

 // Only the newest confirmed meetup in this chat carries the follow-up strip
 const latestAcceptedMeetupId = useMemo(() => {
 for (let idx = messages.length - 1; idx >= 0; idx -= 1) {
 const m = messages[idx];
 if (m?.messageType === 'meetup_proposal' && meetupStatusOf(m.meetup) === 'accepted') return m._id;
 }
 return null;
 }, [messages]);

 // Trigger smart meetup discovery when modal opens; invalidate in-flight lookup on close
 useEffect(() => {
 if (meetupModalOpen) {
 fetchSmartSafeSpots();
 } else {
 meetupFetchReqIdRef.current += 1;
 }
 }, [meetupModalOpen]);

 // Respond to Offer (Accept / Decline)
 const markOfferSettled = (messageId, status, convId) => {
 if (!status) return;
 if (convId && String(activeConvIdRef.current || '') !== String(convId)) return;
 setMessages((prev) =>
 prev.map((m) =>
 m._id === messageId && m.offer ? { ...m, offer: { ...m.offer, status } } : m
 )
 );
 };

 const handleRespondToOffer = async (messageId, action) => {
 if (offerActionPendingRef.current[messageId]) return;
 const convId = activeConvIdRef.current;
 offerActionPendingRef.current[messageId] = true;
 setOfferActionPending((prev) => ({ ...prev, [messageId]: true }));
 try {
 const res = await API.patch(`/chat/messages/${messageId}/offer`, { action });
 if (res.data?.success && String(activeConvIdRef.current || '') === String(convId)) {
 setMessages((prev) =>
 prev.map((m) => (m._id === messageId ? res.data.message : m))
 );
 if (res.data.systemMessage) {
 setMessages((prev) =>
 prev.some((m) => m._id === res.data.systemMessage._id)
 ? prev
 : [...prev, res.data.systemMessage]
 );
 }
 }
 } catch (err) {
 if (err.response?.status === 409) markOfferSettled(messageId, err.response?.data?.status, convId);
 showToast(err.response?.data?.message || 'Failed to process offer response.', 'error');
 } finally {
 delete offerActionPendingRef.current[messageId];
 setOfferActionPending((prev) => {
 const next = { ...prev };
 delete next[messageId];
 return next;
 });
 }
 };

 // Counter Offer Submit
 const handleCounterOfferSubmit = async (e) => {
 e.preventDefault();
 if (!counterAmount || Number(counterAmount) <= 0 || !counterMessageId) return;
 const convId = activeConvIdRef.current;
 const targetMsgId = counterMessageId;

 setCounterSubmitting(true);
 try {
 const res = await API.patch(`/chat/messages/${targetMsgId}/offer`, {
 action: 'counter',
 counterAmount: Number(counterAmount),
 });

 if (res.data?.success) {
 if (String(activeConvIdRef.current || '') === String(convId)) {
 setMessages((prev) => {
 const updated = prev.map((m) => (m._id === targetMsgId ? res.data.message : m));
 const appended = res.data.counterMessage || res.data.systemMessage;
 if (appended && !updated.some((m) => m._id === appended._id)) {
 return [...updated, appended];
 }
 return updated;
 });
 }
 const latestMsg = res.data.counterMessage || res.data.systemMessage;
 if (latestMsg && convId) {
 setConversations((prev) =>
 prev.map((c) =>
 String(c._id) === String(convId)
 ? { ...c, lastMessage: latestMsg, lastMessageAt: latestMsg.createdAt || new Date().toISOString() }
 : c
 )
 );
 }
 setCounterModalOpen(false);
 setCounterAmount('');
 setCounterMessageId(null);
 showToast('Counter-offer sent!', 'success');
 }
 } catch (err) {
 if (err.response?.status === 409) {
 markOfferSettled(targetMsgId, err.response?.data?.status, convId);
 setCounterModalOpen(false);
 }
 showToast(err.response?.data?.message || 'Failed to send counter offer.', 'error');
 } finally {
 setCounterSubmitting(false);
 }
 };

 // Mark Listing as Sold (goods -> /mark-sold with buyer attribution) or Completed (services -> /status)
 const handleMarkListingSold = async (listingId, listingMode = 'second-hand') => {
 if (!listingId) return;
 const isService = listingMode === 'service';
 const nextStatus = isService ? 'completed' : 'sold';
 try {
 const res = isService
 ? await API.patch(`/listings/${listingId}/status`, { status: 'completed' })
 : await API.post(`/listings/${listingId}/mark-sold`, {
 ...(otherUserId ? { soldToUserId: otherUserId } : {}),
 });
 if (res.data?.success) {
 setConversations((prev) =>
 prev.map((c) =>
 c.listing && String(c.listing._id || c.listing) === String(listingId)
 ? { ...c, listing: { ...c.listing, status: nextStatus } }
 : c
 )
 );
 showToast(
 isService
 ? 'Service marked as completed.'
 : 'Listing marked as sold. Completed deals counter updated.',
 'success'
 );
 }
 } catch (err) {
 showToast(err.response?.data?.message || 'Failed to update listing status.', 'error');
 }
 };

 // Submit In-Chat Seller Feedback (Buyer live review submission)
 const handleSubmitReview = async (e) => {
 e.preventDefault();
 if (!reviewComment.trim() || !otherUserId) {
 showToast('Please provide feedback comments.', 'error');
 return;
 }

 setReviewSubmitting(true);
 try {
 const res = await API.post(`/users/${otherUserId}/reviews`, {
 listingId: activeConversation?.listing?._id,
 ratingType: reviewType,
 stars: reviewStars,
 itemAccuracy: reviewAccuracy,
 communication: reviewCommunication,
 punctuality: reviewPunctuality,
 comment: reviewComment.trim(),
 });

 if (res.data?.success) {
 showToast('Feedback submitted. Seller rating and scorecard updated.', 'success');
 setReviewModalOpen(false);
 setReviewComment('');
 }
 } catch (err) {
 showToast(err.response?.data?.message || 'Failed to submit feedback.', 'error');
 } finally {
 setReviewSubmitting(false);
 }
 };

 // Accept Message Request
 const handleAcceptRequest = async () => {
 if (!activeConvId || isDraftConvId(activeConvId)) return;
 setActionLoading(true);
 try {
 const res = await API.patch(`/chat/conversations/${activeConvId}/accept`);
 if (res.data?.success) {
 setConversations((prev) =>
 prev.map((c) => (c._id === activeConvId ? { ...c, status: 'accepted', unreadCount: 0 } : c))
 );
 refreshUnreadCount();
 }
 } catch {
 showToast('Failed to accept message request.', 'error');
 } finally {
 setActionLoading(false);
 }
 };

 // Decline Message Request
 const handleDeclineRequest = () => {
 if (!activeConvId || isDraftConvId(activeConvId)) return;
 setConfirmModalConfig({
 isOpen: true,
 title: 'Decline Message Request?',
 message: `${otherUser?.name || 'This user'} will no longer be able to message you in this conversation.`,
 confirmText: 'Decline Request',
 variant: 'danger',
 icon: XCircle,
 onConfirm: async () => {
 try {
 const res = await API.patch(`/chat/conversations/${activeConvId}/decline`);
 if (res.data?.success) {
 setConversations((prev) =>
 prev.map((c) => (c._id === activeConvId ? { ...c, status: 'declined' } : c))
 );
 }
 } catch {
 showToast('Failed to decline request.', 'error');
 } finally {
 setConfirmModalConfig((prev) => ({ ...prev, isOpen: false }));
 }
 },
 });
 };

 // Block User
 const promptBlockUser = () => {
 setMoreMenuOpen(false);
 setConfirmModalConfig({
 isOpen: true,
 title: `Block ${otherUser?.name || 'User'}?`,
 message:
 'They will no longer be able to message you or view your listings. You can unblock them at any time.',
 confirmText: 'Block User',
 variant: 'danger',
 icon: Ban,
 onConfirm: async () => {
 try {
 await API.post(`/chat/block/${otherUserId}`);
 await fetchBlockedUsers();
 showToast('User blocked.', 'info');
 } catch {
 showToast('Failed to block user.', 'error');
 } finally {
 setConfirmModalConfig((prev) => ({ ...prev, isOpen: false }));
 }
 },
 });
 };

 // Unblock User
 const handleUnblockUser = async () => {
 try {
 await API.post(`/chat/unblock/${otherUserId}`);
 await fetchBlockedUsers();
 showToast('User unblocked.', 'success');
 } catch {
 showToast('Failed to unblock user.', 'error');
 }
 };

 // WhatsApp-Style Long-Press Handlers for Inbox Rows (Primary & Requests)
 const cancelLongPress = () => {
 if (longPressTimerRef.current) {
 clearTimeout(longPressTimerRef.current);
 longPressTimerRef.current = null;
 }
 };

 const startLongPress = (conv, clientX = 0, clientY = 0) => {
 cancelLongPress();
 longPressTriggeredRef.current = false;
 longPressOriginRef.current = { x: clientX, y: clientY };
 longPressTimerRef.current = setTimeout(() => {
 longPressTriggeredRef.current = true;
 hapticLongPress();
 setChatActionSheetConv(conv);
 }, 480);
 };

 const handleLongPressMove = (clientX, clientY) => {
 if (!longPressTimerRef.current) return;
 const dx = Math.abs(clientX - longPressOriginRef.current.x);
 const dy = Math.abs(clientY - longPressOriginRef.current.y);
 if (dx > 10 || dy > 10) {
 cancelLongPress();
 }
 };

 // Delete Chat (Removes thread from current user's inbox; purges fully when both users delete)
 const promptDeleteConversation = (conv) => {
 if (!conv?._id || isDraftConvId(conv._id)) return;
 const partner = getOtherParticipant(conv);
 setChatActionSheetConv(null);
 setMoreMenuOpen(false);
 setConfirmModalConfig({
 isOpen: true,
 title: `Delete chat with ${partner?.name || 'this user'}?`,
 message:
 'This conversation and its previous messages will be removed from your inbox. If they message you again later, a fresh thread will appear.',
 confirmText: 'Delete Chat',
 variant: 'danger',
 icon: Trash2,
 onConfirm: async () => {
 try {
 const res = await API.delete(`/chat/conversations/${conv._id}`);
 if (res.data?.success) {
 setConversations((prev) => prev.filter((c) => c._id !== conv._id));
 removeThread(currentUserId, conv._id);
 if (activeConvIdRef.current === conv._id) {
 closeConversation();
 setMessages([]);
 }
 refreshUnreadCount();
 showToast('Chat deleted.', 'info');
 }
 } catch (err) {
 showToast(err.response?.data?.message || 'Failed to delete chat.', 'error');
 } finally {
 setConfirmModalConfig((prev) => ({ ...prev, isOpen: false }));
 }
 },
 });
 };

 const listingPrice = Number(activeConversation?.listing?.price) || 0;
 const activeListingStatus = activeConversation?.listing?.status || 'active';
 const isActiveListingUnavailable = Boolean(activeListingId) && activeListingStatus === 'inactive';
 const isActiveListingSold =
 Boolean(activeListingId) && (activeListingStatus === 'sold' || activeListingStatus === 'completed');
 const isDeclined = activeConversation?.status === 'declined';
 const canMakeOffer =
 Boolean(activeListingId) &&
 !isListingSeller &&
 !isOtherUserBlocked &&
 !isDeclined &&
 activeConversation?.listing?.acceptsOffers !== false &&
 activeListingStatus === 'active';

 // One inbox row for one product chat (used in the main list and in a person's grouped view)
 const renderConversationRow = (conv, { inPersonView = false } = {}) => {
 const partner = getOtherParticipant(conv);
 const partnerId = (partner?._id || partner?.id)?.toString();
 const partnerOnline = Boolean(
 partnerId && presenceMap[partnerId] !== undefined
 ? presenceMap[partnerId]?.isOnline
 : conv.partnerPresence?.isOnline
 );
 const isSelected = conv._id === activeConvId;
 const hasUnread = (conv.unreadCount || 0) > 0 || Boolean(conv.isMarkedUnread);
 const draftText = drafts[conv._id];
 const preview = getMessagePreview(conv.lastMessage);
 const listingPreview = getListingPreview(conv);
 const lastTickStatus = conv.lastMessage
 ? getMessageTickStatus(conv.lastMessage, currentUserId, partnerId)
 : null;

 return (
 <button
 key={conv._id}
 type="button"
 onTouchStart={(e) => {
 const touch = e.touches?.[0];
 startLongPress(conv, touch?.clientX || 0, touch?.clientY || 0);
 }}
 onTouchMove={(e) => {
 const touch = e.touches?.[0];
 if (touch) handleLongPressMove(touch.clientX, touch.clientY);
 }}
 onTouchEnd={cancelLongPress}
 onTouchCancel={cancelLongPress}
 onMouseDown={(e) => {
 if (e.button === 0) startLongPress(conv, e.clientX, e.clientY);
 }}
 onMouseMove={(e) => handleLongPressMove(e.clientX, e.clientY)}
 onMouseUp={cancelLongPress}
 onMouseLeave={cancelLongPress}
 onContextMenu={(e) => {
 e.preventDefault();
 cancelLongPress();
 setChatActionSheetConv(conv);
 }}
 onClick={() => {
 if (longPressTriggeredRef.current) {
 longPressTriggeredRef.current = false;
 return;
 }
 openConversation(conv._id);
 requestNotificationPermission();
 }}
 className={`w-full px-3.5 py-3 flex items-center gap-3 text-left transition cursor-pointer select-none ${
 isSelected
 ? 'bg-brand-50/75 border-l-4 border-brand-500'
 : 'hover:bg-slate-50 active:bg-slate-100 border-l-4 border-transparent'
 }`}
 style={{ WebkitTouchCallout: 'none' }}
 >
 {/* Partner Avatar + Live Online Presence Dot (product photo inside a person's grouped view) */}
 <div className="relative shrink-0">
 {inPersonView ? (
 <ListingThumb preview={listingPreview} className="w-11 h-11 rounded-xl" />
 ) : (
 <div className="w-11 h-11 rounded-full bg-slate-100 text-slate-700 font-bold text-sm flex items-center justify-center border border-slate-200 overflow-hidden">
 {partner?.avatar ? (
 <img
 src={resolveMediaUrl(partner.avatar)}
 alt={partner?.name}
 className="w-full h-full object-cover"
 />
 ) : (
 partner?.name?.charAt(0).toUpperCase() || 'U'
 )}
 </div>
 )}
 {!inPersonView && partnerOnline && (
 <span
 className="absolute bottom-0 right-0 w-3 h-3 rounded-full bg-emerald-500 border-2 border-white"
 title="Online now"
 />
 )}
 </div>

 <div className="flex-1 min-w-0">
 <div className="flex items-center justify-between gap-2">
 <p className={`text-xs truncate ${hasUnread ? 'font-black text-slate-900' : 'font-bold text-slate-900'}`}>
 {partner?.name || 'oBuy Member'}
 </p>
 <div className="flex items-center gap-1 shrink-0">
 {conv.isPinned && (
 <Pin className="w-3 h-3 text-brand-500 shrink-0" title="Pinned" />
 )}
 <span
 className={`text-[10px] tabular-nums ${
 hasUnread ? 'text-brand-600 font-bold' : 'text-slate-400 font-medium'
 }`}
 >
 {formatInboxTime(conv.lastMessageAt)}
 </span>
 </div>
 </div>

 {/* Product context: thumbnail, title, price and status chip */}
 <div className="flex items-center gap-1.5 min-w-0 mt-0.5">
 {!inPersonView && <ListingThumb preview={listingPreview} className="w-4 h-4 rounded" />}
 <p className={`text-[11px] font-semibold truncate min-w-0 ${listingPreview.closed ? 'text-slate-400' : 'text-slate-600'}`}>
 {listingPreview.removed ? `Listing removed${listingPreview.title && listingPreview.title !== 'Listing removed' ? `: ${listingPreview.title}` : ''}` : listingPreview.title}
 </p>
 {listingPreview.price !== null && !listingPreview.removed && (
 <span className="text-[10px] font-extrabold text-emerald-700 shrink-0">
 {formatPrice(listingPreview.price, listingPreview.priceType)}
 </span>
 )}
 <ListingStatusChip preview={listingPreview} />
 </div>

 <div className="flex items-center justify-between mt-0.5 gap-2">
 <div className="flex items-center gap-1 min-w-0 flex-1">
 {draftText ? (
 <p className="text-[11px] truncate">
 <span className="font-bold text-brand-600">Draft: </span>
 <span className="text-slate-600">{draftText}</span>
 </p>
 ) : (
 <>
 {lastTickStatus && <MessageTicks status={lastTickStatus} />}
 {preview.type === 'voice' && <Mic className="w-3 h-3 text-brand-500 shrink-0" />}
 {preview.type === 'offer' && <Tag className="w-3 h-3 text-amber-600 shrink-0" />}
 {preview.type === 'meetup' && <MapPin className="w-3 h-3 text-blue-500 shrink-0" />}
 <p
 className={`text-[11px] truncate ${
 preview.type === 'deleted'
 ? 'italic text-slate-400'
 : hasUnread
 ? 'text-slate-900 font-semibold'
 : 'text-slate-500'
 }`}
 >
 {preview.label}
 </p>
 </>
 )}
 </div>

 {conv.status === 'pending' ? (
 <span className="text-[10px] font-bold text-amber-700 bg-amber-50 px-2 py-0.5 rounded-full border border-amber-200 shrink-0">
 Request
 </span>
 ) : conv.unreadCount > 0 ? (
 <span className="min-w-[18px] h-[18px] px-1.5 rounded-full bg-brand-600 text-white text-[10px] font-black flex items-center justify-center shrink-0">
 {conv.unreadCount > 99 ? '99+' : conv.unreadCount}
 </span>
 ) : conv.isMarkedUnread ? (
 <span className="w-2.5 h-2.5 rounded-full bg-brand-600 shrink-0" title="Marked unread" />
 ) : null}
 </div>
 </div>
 </button>
 );
 };

 // Grouped row for a person with 2 or more product chats in the current list
 const renderPersonGroupRow = (row) => {
 const { partnerId, convs } = row;
 const latest = convs[0];
 const partner = getOtherParticipant(latest);
 const partnerOnline = Boolean(
 partnerId && presenceMap[partnerId] !== undefined
 ? presenceMap[partnerId]?.isOnline
 : latest.partnerPresence?.isOnline
 );
 const unreadTotal = convs.reduce((sum, cv) => sum + (cv.unreadCount || 0), 0);
 const anyMarkedUnread = convs.some((cv) => cv.isMarkedUnread);
 const hasUnread = unreadTotal > 0 || anyMarkedUnread;
 const anyPinned = convs.some((cv) => cv.isPinned);
 const pendingCount = convs.filter((cv) => cv.status === 'pending').length;
 const isSelected = convs.some((cv) => cv._id === activeConvId);
 const preview = getMessagePreview(latest.lastMessage);
 const latestListing = getListingPreview(latest);
 const thumbs = convs.slice(0, 3).map((cv) => getListingPreview(cv));

 return (
 <button
 key={`person_${partnerId}`}
 type="button"
 onClick={() => openPersonView(partnerId)}
 className={`w-full px-3.5 py-3 flex items-center gap-3 text-left transition cursor-pointer select-none ${
 isSelected
 ? 'bg-brand-50/75 border-l-4 border-brand-500'
 : 'hover:bg-slate-50 active:bg-slate-100 border-l-4 border-transparent'
 }`}
 >
 <div className="relative shrink-0">
 <div className="w-11 h-11 rounded-full bg-slate-100 text-slate-700 font-bold text-sm flex items-center justify-center border border-slate-200 overflow-hidden">
 {partner?.avatar ? (
 <img src={resolveMediaUrl(partner.avatar)} alt={partner?.name} className="w-full h-full object-cover" />
 ) : (
 partner?.name?.charAt(0).toUpperCase() || 'U'
 )}
 </div>
 {partnerOnline && (
 <span className="absolute bottom-0 right-0 w-3 h-3 rounded-full bg-emerald-500 border-2 border-white" title="Online now" />
 )}
 </div>

 <div className="flex-1 min-w-0">
 <div className="flex items-center justify-between gap-2">
 <p className={`text-xs truncate ${hasUnread ? 'font-black text-slate-900' : 'font-bold text-slate-900'}`}>
 {partner?.name || 'oBuy Member'}
 </p>
 <div className="flex items-center gap-1 shrink-0">
 {anyPinned && <Pin className="w-3 h-3 text-brand-500 shrink-0" title="Pinned" />}
 <span className={`text-[10px] tabular-nums ${hasUnread ? 'text-brand-600 font-bold' : 'text-slate-400 font-medium'}`}>
 {formatInboxTime(latest.lastMessageAt)}
 </span>
 </div>
 </div>

 <div className="flex items-center gap-1.5 min-w-0 mt-0.5">
 <div className="flex -space-x-1.5 shrink-0">
 {thumbs.map((tp, idx) => (
 <ListingThumb key={idx} preview={tp} className="w-4 h-4 rounded ring-1 ring-white" />
 ))}
 </div>
 <span className="text-[10px] font-bold text-brand-700 bg-brand-50 px-1.5 py-0.5 rounded-full border border-brand-100 shrink-0">
 {convs.length} items
 </span>
 <p className="text-[11px] font-semibold text-slate-500 truncate min-w-0">{latestListing.title}</p>
 </div>

 <div className="flex items-center justify-between mt-0.5 gap-2">
 <div className="flex items-center gap-1 min-w-0 flex-1">
 {preview.type === 'voice' && <Mic className="w-3 h-3 text-brand-500 shrink-0" />}
 {preview.type === 'offer' && <Tag className="w-3 h-3 text-amber-600 shrink-0" />}
 {preview.type === 'meetup' && <MapPin className="w-3 h-3 text-blue-500 shrink-0" />}
 <p className={`text-[11px] truncate ${preview.type === 'deleted' ? 'italic text-slate-400' : hasUnread ? 'text-slate-900 font-semibold' : 'text-slate-500'}`}>
 {preview.label}
 </p>
 </div>
 {pendingCount > 0 ? (
 <span className="text-[10px] font-bold text-amber-700 bg-amber-50 px-2 py-0.5 rounded-full border border-amber-200 shrink-0">
 {pendingCount === 1 ? 'Request' : `${pendingCount} requests`}
 </span>
 ) : unreadTotal > 0 ? (
 <span className="min-w-[18px] h-[18px] px-1.5 rounded-full bg-brand-600 text-white text-[10px] font-black flex items-center justify-center shrink-0">
 {unreadTotal > 99 ? '99+' : unreadTotal}
 </span>
 ) : anyMarkedUnread ? (
 <span className="w-2.5 h-2.5 rounded-full bg-brand-600 shrink-0" title="Marked unread" />
 ) : null}
 </div>
 </div>
 <ChevronRight className="w-4 h-4 text-slate-300 shrink-0" />
 </button>
 );
 };

 // A person's product chats: open items first, sold or removed items in a collapsed section
 const renderPersonView = () => {
 const partner = personPartner;
 return (
 <div>
 <div className="px-3 py-2.5 flex items-center gap-2.5 bg-slate-50/80 sticky top-0 z-10 border-b border-slate-100">
 <button
 type="button"
 onClick={closePersonView}
 className="p-1.5 -ml-1 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition cursor-pointer"
 title="Back to all chats"
 aria-label="Back to all chats"
 >
 <ChevronLeft className="w-5 h-5" />
 </button>
 <div className="w-8 h-8 rounded-full bg-slate-100 text-slate-700 font-bold text-xs flex items-center justify-center border border-slate-200 overflow-hidden shrink-0">
 {partner?.avatar ? (
 <img src={resolveMediaUrl(partner.avatar)} alt={partner?.name} className="w-full h-full object-cover" />
 ) : (
 partner?.name?.charAt(0).toUpperCase() || 'U'
 )}
 </div>
 <div className="min-w-0 flex-1">
 <p className="text-xs font-black text-slate-900 truncate">{partner?.name || 'oBuy Member'}</p>
 <p className="text-[10px] font-semibold text-slate-500">
 {personConversations.length} {personConversations.length === 1 ? 'item' : 'items'}
 </p>
 </div>
 {inboxPersonId && (
 <Link
 to={`/profile/${inboxPersonId}`}
 className="text-[10px] font-bold text-brand-700 hover:underline shrink-0"
 >
 View profile
 </Link>
 )}
 </div>

 {personConversations.length === 0 ? (
 <div className="p-8 text-center text-xs text-slate-400 space-y-2">
 <MessageSquare className="w-8 h-8 text-slate-300 mx-auto" />
 <p className="font-semibold text-slate-600">No chats with this person yet</p>
 <p className="text-[11px]">Open one of their listings and tap Message Seller to start a chat about it.</p>
 </div>
 ) : (
 <div className="divide-y divide-slate-100">
 {personOpenConversations.map((cv) => renderConversationRow(cv, { inPersonView: true }))}

 {personClosedConversations.length > 0 && (
 <>
 <button
 type="button"
 onClick={() => setClosedItemsOpen((v) => !v)}
 aria-expanded={closedItemsOpen}
 className="w-full px-3.5 py-2 flex items-center justify-between text-[11px] font-bold text-slate-500 bg-slate-50 hover:bg-slate-100 transition cursor-pointer"
 >
 <span>Closed items ({personClosedConversations.length})</span>
 {closedItemsOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
 </button>
 {closedItemsOpen &&
 personClosedConversations.map((cv) => renderConversationRow(cv, { inPersonView: true }))}
 </>
 )}
 </div>
 )}
 </div>
 );
 };

 if (!user) {
 return (
 <div className="flex-1 h-full w-full flex items-center justify-center bg-slate-50 px-4 py-10">
 <div className="max-w-md w-full bg-white rounded-3xl p-8 border border-slate-200 text-center space-y-4">
 <div className="w-14 h-14 rounded-2xl bg-brand-50 text-brand-600 flex items-center justify-center mx-auto border border-brand-100">
 <MessageSquare className="w-7 h-7" />
 </div>
 <h2 className="text-xl font-black text-slate-900">Sign in to access your Inbox</h2>
 <p className="text-xs text-slate-500 leading-relaxed">
 Chat directly with sellers and buyers, send voice notes, negotiate offers, and pick verified safe public meetup spots.
 </p>
 <div className="flex gap-2.5 pt-2">
 <button
 type="button"
 onClick={() => openAuthModal('login')}
 className="flex-1 py-2.5 px-4 bg-brand-600 hover:bg-brand-700 text-white rounded-xl text-xs font-bold transition cursor-pointer"
 >
 Log In
 </button>
 <button
 type="button"
 onClick={() => openAuthModal('register')}
 className="flex-1 py-2.5 px-4 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-xl text-xs font-bold transition cursor-pointer"
 >
 Create Account
 </button>
 </div>
 </div>
 </div>
 );
 }

 return (
 <div className="flex-1 h-full w-full md:max-w-7xl md:mx-auto md:px-6 lg:px-8 p-0 overflow-hidden flex flex-col relative">
 <div className="flex-1 bg-white rounded-none border-0 md:border-x md:border-slate-200 overflow-hidden flex min-h-0">
 {/* Left Sidebar: WhatsApp-Smooth Searchable & Filterable Inbox */}
 <aside
 className={`w-full md:w-80 lg:w-[340px] border-r border-slate-200 flex flex-col shrink-0 bg-white ${
 activeConvId ? 'hidden md:flex' : 'flex'
 }`}
 >
 <div className="px-4 pt-3.5 pb-2.5 border-b border-slate-100 space-y-2.5 shrink-0">
 <div className="flex items-center justify-between">
 <h2 className="text-base font-black text-slate-900 flex items-center gap-2 tracking-tight">
 <MessageSquare className="w-5 h-5 text-brand-600" />
 <span>Inbox</span>
 </h2>
 <span className="text-[11px] font-semibold text-slate-400">
 {validConversations.length} {validConversations.length === 1 ? 'chat' : 'chats'}
 </span>
 </div>

 {!inboxPersonId && (
 <>
 {/* Inbox Search Input */}
 <div className="relative flex items-center bg-slate-100/90 rounded-full px-3 py-1.5 border border-transparent focus-within:bg-white focus-within:border-brand-300 focus-within:ring-2 focus-within:ring-brand-100 transition">
 <Search className="w-3.5 h-3.5 text-slate-400 shrink-0 mr-2" />
 <input
 type="text"
 value={inboxSearch}
 onChange={(e) => setInboxSearch(e.target.value)}
 placeholder="Search name, item, or message..."
 className="w-full min-w-0 bg-transparent border-none text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none"
 />
 {inboxSearch && (
 <button
 type="button"
 onClick={() => setInboxSearch('')}
 aria-label="Clear inbox search"
 className="p-0.5 text-slate-400 hover:text-slate-700 cursor-pointer shrink-0"
 >
 <X className="w-3.5 h-3.5" />
 </button>
 )}
 </div>

 {/* Primary / Requests Switcher */}
 <div className="flex bg-slate-100/80 p-1 rounded-xl gap-1">
 <button
 type="button"
 onClick={() => setInboxTab('primary')}
 className={`flex-1 py-1.5 px-3 rounded-lg text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer ${
 inboxTab === 'primary'
 ? 'bg-white text-brand-700 border border-brand-200/80'
 : 'text-slate-600 hover:text-slate-900 border border-transparent'
 }`}
 >
 <Inbox className="w-3.5 h-3.5" />
 <span>Primary</span>
 </button>

 <button
 type="button"
 onClick={() => setInboxTab('requests')}
 className={`flex-1 py-1.5 px-3 rounded-lg text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer ${
 inboxTab === 'requests'
 ? 'bg-white text-brand-700 border border-brand-200/80'
 : 'text-slate-600 hover:text-slate-900 border border-transparent'
 }`}
 >
 <span>Requests</span>
 {requestsConversations.length > 0 && (
 <span className="min-w-[16px] h-4 px-1 rounded-full bg-brand-100 text-brand-700 text-[10px] font-bold flex items-center justify-center">
 {requestsConversations.length}
 </span>
 )}
 </button>
 </div>

 {/* WhatsApp-Style Quick Filter Chips */}
 <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
 {[
 { id: 'all', label: 'All' },
 { id: 'unread', label: 'Unread' },
 { id: 'buying', label: 'Buying' },
 { id: 'selling', label: 'Selling' },
 ].map((chip) => {
 const active = inboxFilter === chip.id;
 return (
 <button
 key={chip.id}
 type="button"
 onClick={() => setInboxFilter(chip.id)}
 className={`px-2.5 py-1 rounded-full text-[11px] font-bold border transition whitespace-nowrap shrink-0 cursor-pointer ${
 active
 ? 'bg-brand-50 text-brand-700 border-brand-200'
 : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
 }`}
 >
 {chip.label}
 </button>
 );
 })}
 </div>
 </>
 )}
 </div>

 {/* Conversations Scroll Area */}
 <div className="flex-1 overflow-y-auto overscroll-contain divide-y divide-slate-100">
 {loadingConvs ? (
 <div className="p-4 space-y-3">
 {[0, 1, 2, 3].map((idx) => (
 <div key={idx} className="flex items-center gap-3 p-2">
 <div className="w-11 h-11 rounded-full obuy-shimmer shrink-0" />
 <div className="flex-1 space-y-2">
 <div className="h-3 w-28 rounded obuy-shimmer" />
 <div className="h-2.5 w-44 rounded obuy-shimmer" />
 </div>
 </div>
 ))}
 </div>
 ) : inboxPersonId ? (
 renderPersonView()
 ) : displayedConversations.length === 0 ? (
 <div className="p-8 text-center text-xs text-slate-400 space-y-2">
 <MessageSquare className="w-8 h-8 text-slate-300 mx-auto" />
 <p className="font-semibold text-slate-600">
 {inboxSearch || inboxFilter !== 'all'
 ? 'No matching chats'
 : inboxTab === 'requests'
 ? 'No pending requests'
 : 'No conversations yet'}
 </p>
 <p className="text-[11px]">
 {inboxSearch || inboxFilter !== 'all'
 ? 'Try a different search term or switch back to All.'
 : inboxTab === 'requests'
 ? 'Unaccepted message requests from new buyers will appear here.'
 : 'Find an item or service to start chatting!'}
 </p>
 </div>
 ) : (
 inboxRows.map((row) =>
 row.type === 'group' ? renderPersonGroupRow(row) : renderConversationRow(row.conv)
 )
 )}
 </div>
 </aside>

 {/* Right Pane: WhatsApp-Smooth Active Chat Window */}
 <section
 className={`flex-1 flex flex-col bg-slate-50/70 min-w-0 h-full overflow-hidden relative ${
 activeConvId ? 'flex' : 'hidden md:flex'
 }`}
 >
 {activeConversation ? (
 <>
 {/* Top Partner & Presence Header */}
 <div className="px-3 py-2.5 sm:px-4 sm:py-3 bg-white border-b border-slate-200 flex items-center justify-between gap-2 shrink-0">
 <div className="flex items-center gap-2.5 min-w-0">
 {/* Mobile Back Button */}
 <button
 type="button"
 onClick={closeConversation}
 className="md:hidden p-1.5 -ml-1 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition cursor-pointer"
 title="Back to Inbox"
 aria-label="Back to Inbox"
 >
 <ChevronLeft className="w-5 h-5" />
 </button>

 {/* Partner Avatar + Live Presence Dot */}
 <Link
 to={otherUserId ? `/profile/${otherUserId}` : '#'}
 className="relative shrink-0"
 >
 <div className="w-10 h-10 rounded-full bg-slate-100 text-slate-700 font-bold text-sm flex items-center justify-center border border-slate-200 overflow-hidden">
 {otherUser?.avatar ? (
 <img
 src={resolveMediaUrl(otherUser.avatar)}
 alt={otherUser?.name}
 className="w-full h-full object-cover"
 />
 ) : (
 otherUser?.name?.charAt(0).toUpperCase() || 'U'
 )}
 </div>
 {activePartnerPresence.isOnline && (
 <span className="absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full bg-emerald-500 border-2 border-white" />
 )}
 </Link>

 <div className="min-w-0">
 <div className="flex items-center gap-1.5">
 <Link
 to={otherUserId ? `/profile/${otherUserId}` : '#'}
 className="text-xs sm:text-sm font-black text-slate-900 truncate hover:underline transition"
 >
 {otherUser?.name || 'Member'}
 </Link>
 {otherUser?.isVerified && (
 <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" title="Verified member" />
 )}
 </div>
 <p className="text-[11px] truncate leading-tight mt-0.5">
 {partnerRecording ? (
 <span className="font-bold text-brand-600">recording audio...</span>
 ) : partnerTyping ? (
 <span className="font-bold text-emerald-600">typing...</span>
 ) : activePartnerPresence.isOnline ? (
 <span className="font-semibold text-emerald-600">Online</span>
 ) : activePartnerPresence.lastSeenAt ? (
 <span className="text-slate-400 font-medium">
 {formatLastSeen(activePartnerPresence.lastSeenAt)}
 </span>
 ) : (
 <span className="text-slate-500 truncate">
 {activeConversation.listing?.title}
 </span>
 )}
 </p>
 </div>
 </div>

 <div className="flex items-center gap-1.5 shrink-0">
 {/* Make Offer CTA */}
 {canMakeOffer && (
 <button
 type="button"
 onClick={() => setMakeOfferModalOpen(true)}
 className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-bold bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-200 transition cursor-pointer"
 >
 <Tag className="w-3.5 h-3.5 text-slate-600" />
 <span className="hidden sm:inline">Make Offer</span>
 <span className="sm:hidden">Offer</span>
 </button>
 )}

 {/* In-Chat Search Toggle */}
 <button
 type="button"
 onClick={() => {
 setInChatSearchOpen((v) => !v);
 setInChatSearchQuery('');
 setInChatMatchIdx(0);
 }}
 aria-label="Search in conversation"
 title="Search in conversation"
 className={`p-1.5 rounded-xl transition cursor-pointer ${
 inChatSearchOpen
 ? 'bg-brand-50 text-brand-700 border border-brand-200'
 : 'text-slate-500 hover:text-slate-800 hover:bg-slate-100'
 }`}
 >
 <Search className="w-4 h-4" />
 </button>

 {/* Options Menu */}
 <div className="relative">
 <button
 type="button"
 onClick={() => setMoreMenuOpen(!moreMenuOpen)}
 className="p-1.5 rounded-xl text-slate-500 hover:text-slate-800 hover:bg-slate-100 transition cursor-pointer"
 title="More Options"
 aria-label="More Options"
 >
 <MoreVertical className="w-4 h-4" />
 </button>

 {moreMenuOpen && (
 <>
 <div
 className="fixed inset-0 z-40"
 onClick={() => setMoreMenuOpen(false)}
 />
 <div className="absolute right-0 mt-2 w-52 bg-white rounded-2xl border border-slate-200 py-1.5 z-50">
 {activeListingId ? (
 <Link
 to={`/listing/${activeListingId}`}
 onClick={() => setMoreMenuOpen(false)}
 className="flex items-center gap-2 px-4 py-2 text-xs text-slate-700 hover:bg-slate-50 font-medium"
 >
 <ExternalLink className="w-3.5 h-3.5 text-slate-400" />
 View Listing
 </Link>
 ) : (
 <p className="flex items-center gap-2 px-4 py-2 text-xs text-slate-400 font-medium">
 <ExternalLink className="w-3.5 h-3.5 text-slate-300" />
 Listing removed
 </p>
 )}

 {otherUserId && (
 <Link
 to={`/profile/${otherUserId}`}
 onClick={() => setMoreMenuOpen(false)}
 className="flex items-center gap-2 px-4 py-2 text-xs text-slate-700 hover:bg-slate-50 font-medium"
 >
 <ShieldCheck className="w-3.5 h-3.5 text-brand-500" />
 View Seller Scorecard
 </Link>
 )}

 {!isActiveDraft && (
 <button
 type="button"
 onClick={() => {
 setMoreMenuOpen(false);
 handleTogglePinChat(activeConversation);
 }}
 className="w-full flex items-center gap-2 px-4 py-2 text-xs text-slate-700 hover:bg-slate-50 font-medium cursor-pointer"
 >
 {activeConversation.isPinned ? (
 <>
 <PinOff className="w-3.5 h-3.5 text-slate-400" />
 Unpin Chat
 </>
 ) : (
 <>
 <Pin className="w-3.5 h-3.5 text-brand-500" />
 Pin Chat
 </>
 )}
 </button>
 )}

 {!isOtherUserBlocked ? (
 <button
 type="button"
 onClick={promptBlockUser}
 className="w-full flex items-center gap-2 px-4 py-2 text-xs text-rose-600 hover:bg-rose-50 font-semibold cursor-pointer"
 >
 <Ban className="w-3.5 h-3.5 text-rose-500" />
 Block User
 </button>
 ) : (
 <button
 type="button"
 onClick={() => {
 setMoreMenuOpen(false);
 handleUnblockUser();
 }}
 className="w-full flex items-center gap-2 px-4 py-2 text-xs text-slate-700 hover:bg-slate-50 font-semibold cursor-pointer"
 >
 <UserX className="w-3.5 h-3.5 text-brand-500" />
 Unblock User
 </button>
 )}

 {!isActiveDraft && (
 <button
 type="button"
 onClick={() => promptDeleteConversation(activeConversation)}
 className="w-full flex items-center gap-2 px-4 py-2 text-xs text-rose-600 hover:bg-rose-50 font-semibold border-t border-slate-100 cursor-pointer"
 >
 <Trash2 className="w-3.5 h-3.5 text-rose-500" />
 Delete Chat
 </button>
 )}
 </div>
 </>
 )}
 </div>
 </div>
 </div>

 {/* Compact Sticky Listing Context Strip + Safety Tools */}
 <div className="px-3 sm:px-4 py-2 bg-emerald-50/85 border-b border-emerald-200/80 shrink-0 space-y-1.5">
 <div className="flex items-center justify-between gap-2">
 {activeListingId ? (
 <Link
 to={`/listing/${activeListingId}`}
 className="flex items-center gap-2 min-w-0 group"
 >
 <div className="w-7 h-7 rounded-lg bg-white border border-emerald-200 overflow-hidden shrink-0">
 {activeConversation.listing?.images?.[0]?.url ? (
 <img
 src={resolveMediaUrl(activeConversation.listing.images[0].url)}
 alt=""
 className="w-full h-full object-cover"
 />
 ) : (
 <div className="w-full h-full flex items-center justify-center text-[9px] text-slate-400">
 Item
 </div>
 )}
 </div>
 <div className="min-w-0">
 <div className="flex items-center gap-1.5 min-w-0">
 <p
 className={`text-[11px] font-bold truncate group-hover:underline ${
 isActiveListingUnavailable || isActiveListingSold ? 'text-slate-500' : 'text-slate-900'
 }`}
 >
 {activeConversation.listing?.title || 'Listing'}
 </p>
 {isActiveListingUnavailable && (
 <span className="text-[9px] font-bold text-amber-800 bg-amber-100 px-1.5 py-0.5 rounded-full border border-amber-200 shrink-0">
 Unavailable
 </span>
 )}
 {isActiveListingSold && (
 <span className="text-[9px] font-bold text-rose-700 bg-rose-50 px-1.5 py-0.5 rounded-full border border-rose-200 shrink-0">
 {activeListingStatus === 'completed' ? 'Completed' : 'Sold'}
 </span>
 )}
 </div>
 <p className="text-[10px] font-extrabold text-emerald-800 truncate">
 {isActiveListingUnavailable
 ? isListingSeller
 ? 'Expired or paused. Tap to open and renew'
 : 'This listing is currently unavailable'
 : formatPrice(
 activeConversation.listing?.price,
 activeConversation.listing?.priceType
 )}
 </p>
 </div>
 </Link>
 ) : (
 <div className="flex items-center gap-2 min-w-0">
 <div className="w-7 h-7 rounded-lg bg-white border border-slate-200 overflow-hidden shrink-0 flex items-center justify-center text-[8px] font-bold text-slate-400">
 N/A
 </div>
 <div className="min-w-0">
 <p className="text-[11px] font-bold text-slate-500 truncate">
 Listing removed{activeConversation.listingSnapshot?.title ? `: ${activeConversation.listingSnapshot.title}` : ''}
 </p>
 <p className="text-[10px] font-semibold text-slate-400">The seller deleted this listing. Your messages are kept.</p>
 </div>
 </div>
 )}

 <div className="flex items-center gap-1.5 shrink-0">
 <button
 type="button"
 onClick={() => setAiSafetyModalOpen(true)}
 className="text-[10px] sm:text-[11px] font-bold text-slate-900 bg-white border border-emerald-200/90 hover:border-emerald-400 px-2 py-1 rounded-full flex items-center gap-1 cursor-pointer transition"
 >
 <Sparkles className="w-3 h-3 text-emerald-600 shrink-0" />
 <span>AI Tips</span>
 </button>
 <button
 type="button"
 onClick={() => setMeetupModalOpen(true)}
 className="text-[10px] sm:text-[11px] font-bold text-emerald-900 bg-white/80 border border-emerald-200/90 hover:border-emerald-400 px-2 py-1 rounded-full flex items-center gap-1 cursor-pointer transition"
 >
 <MapPin className="w-3 h-3 text-blue-500 shrink-0" />
 <span>Safe Spot</span>
 </button>
 <button
 type="button"
 onClick={() => setSafetyExpanded((v) => !v)}
 aria-label="Toggle safety rule details"
 className="p-1 rounded-full text-emerald-700 hover:bg-emerald-100 cursor-pointer transition"
 title="Safety rule"
 >
 <ShieldCheck className="w-3.5 h-3.5" />
 </button>
 </div>
 </div>

 {safetyExpanded && (
 <div className="flex items-start justify-between gap-2 pt-1 border-t border-emerald-200/70">
 <p className="text-[11px] text-emerald-900 leading-snug">
 <strong>{sc.chatRuleLabel}</strong> {sc.chatRule}
 </p>
 <SafetyLangToggle tone="emerald" className="shrink-0 mt-0.5" />
 </div>
 )}
 </div>

 {/* In-Chat Search Bar (WhatsApp-style jump-to-match) */}
 {inChatSearchOpen && (
 <div className="px-3 sm:px-4 py-2 bg-white border-b border-slate-200 flex items-center gap-2 shrink-0">
 <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
 <input
 type="text"
 value={inChatSearchQuery}
 onChange={(e) => {
 setInChatSearchQuery(e.target.value);
 setInChatMatchIdx(0);
 }}
 placeholder="Search messages in this chat..."
 className="flex-1 min-w-0 bg-transparent text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none"
 />
 {inChatSearchQuery.trim() && (
 <span className="text-[11px] font-bold text-slate-500 tabular-nums shrink-0">
 {inChatMatches.length > 0 ? `${Math.min(inChatMatchIdx, inChatMatches.length - 1) + 1}/${inChatMatches.length}` : '0'}
 </span>
 )}
 <button
 type="button"
 onClick={() => navigateInChatMatch('prev')}
 disabled={inChatMatches.length === 0}
 aria-label="Previous match"
 className="p-1 rounded-lg text-slate-500 hover:bg-slate-100 disabled:opacity-30 cursor-pointer"
 >
 <ChevronUp className="w-4 h-4" />
 </button>
 <button
 type="button"
 onClick={() => navigateInChatMatch('next')}
 disabled={inChatMatches.length === 0}
 aria-label="Next match"
 className="p-1 rounded-lg text-slate-500 hover:bg-slate-100 disabled:opacity-30 cursor-pointer"
 >
 <ChevronDown className="w-4 h-4" />
 </button>
 <button
 type="button"
 onClick={() => {
 setInChatSearchOpen(false);
 setInChatSearchQuery('');
 }}
 aria-label="Close chat search"
 className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
 >
 <X className="w-4 h-4" />
 </button>
 </div>
 )}

 {/* TikTok-style Request Status Alert */}
 {!isActiveDraft && isPending && amIInitiator && senderMessageCount > 0 && (
 <div className="bg-slate-100 border-b border-slate-200 px-4 py-1.5 text-[11px] text-slate-700 flex items-center gap-2 shrink-0">
 <span className="w-2 h-2 rounded-full bg-brand-500 animate-pulse shrink-0" />
 <span>
 Message request pending acceptance ({senderMessageCount}/5 sent).
 </span>
 </div>
 )}

 {/* Messages Flow (Date Dividers + Unread Divider + Grouped Bubbles + Swipe-to-Reply + Reactions) */}
 <div
 ref={messagesContainerRef}
 onScroll={handleMessagesScroll}
 className="flex-1 px-3 sm:px-4 py-3 overflow-y-auto overscroll-contain min-h-0 relative"
 >
 {!loadingMessages && hasOlderMessages && loadingOlderMessages && (
 <div className="flex justify-center py-2" aria-live="polite">
 <span className="text-[11px] text-slate-500">Loading earlier messages...</span>
 </div>
 )}
 {loadingMessages ? (
 <div className="space-y-3 py-4">
 {[0, 1, 2, 3].map((idx) => (
 <div key={idx} className={`flex ${idx % 2 === 0 ? 'justify-start' : 'justify-end'}`}>
 <div className="h-10 w-48 sm:w-64 rounded-2xl obuy-shimmer" />
 </div>
 ))}
 </div>
 ) : messages.length === 0 ? (
 <div className="h-full flex flex-col items-center justify-center text-center py-8 px-4 space-y-4">
 <div className="w-12 h-12 rounded-2xl bg-brand-50 border border-brand-200/80 text-brand-600 flex items-center justify-center">
 <MessageSquare className="w-6 h-6" />
 </div>
 <div className="space-y-1 max-w-xs">
 <p className="text-xs font-bold text-slate-800">
 Start chatting with {otherUser?.name || 'seller'}
 </p>
 <p className="text-[11px] text-slate-500">
 Tap a quick starter below or write your own message.
 </p>
 </div>
 {!isOtherUserBlocked && !isSenderLimitReached && !isDeclined && !(isPending && amIReceiver) && (
 <div className="flex flex-wrap items-center justify-center gap-1.5 max-w-sm">
 {getQuickStarters({
 isListingSeller,
 listingMode: activeConversation?.listing?.mode,
 }).map((starter) => (
 <button
 key={starter}
 type="button"
 onClick={() => dispatchTextMessage(starter)}
 className="px-3 py-1.5 rounded-full bg-white hover:bg-brand-50 border border-slate-200 hover:border-brand-200 text-slate-700 hover:text-brand-800 text-[11px] font-semibold transition cursor-pointer"
 >
 {starter}
 </button>
 ))}
 </div>
 )}
 </div>
 ) : (
 messages.map((msg, i) => {
 const senderId = (msg.sender?._id || msg.sender?.id || msg.sender)?.toString();
 const isMe = Boolean(currentUserId && senderId && senderId === currentUserId);
 const prevMsg = i > 0 ? messages[i - 1] : null;
 const nextMsg = i < messages.length - 1 ? messages[i + 1] : null;
 const prevSenderId = (prevMsg?.sender?._id || prevMsg?.sender?.id || prevMsg?.sender)?.toString();
 const nextSenderId = (nextMsg?.sender?._id || nextMsg?.sender?.id || nextMsg?.sender)?.toString();

 const showDateSeparator =
 !prevMsg || !isSameCalendarDay(prevMsg.createdAt, msg.createdAt);
 const showUnreadDivider =
 unreadDividerMsgId && String(msg._id) === String(unreadDividerMsgId);

 const closeInTimePrev =
 prevMsg &&
 prevMsg.messageType !== 'system' &&
 prevSenderId === senderId &&
 !showDateSeparator &&
 Math.abs(new Date(msg.createdAt || 0) - new Date(prevMsg.createdAt || 0)) < 3 * 60 * 1000;
 const closeInTimeNext =
 nextMsg &&
 nextMsg.messageType !== 'system' &&
 nextSenderId === senderId &&
 isSameCalendarDay(msg.createdAt, nextMsg.createdAt) &&
 Math.abs(new Date(nextMsg.createdAt || 0) - new Date(msg.createdAt || 0)) < 3 * 60 * 1000;

 const bubbleRadiusClass = isMe
 ? closeInTimePrev && closeInTimeNext
 ? 'rounded-2xl rounded-tr-md rounded-br-md'
 : closeInTimePrev
 ? 'rounded-2xl rounded-tr-md rounded-br-sm'
 : closeInTimeNext
 ? 'rounded-2xl rounded-br-md'
 : 'rounded-2xl rounded-br-sm'
 : closeInTimePrev && closeInTimeNext
 ? 'rounded-2xl rounded-tl-md rounded-bl-md'
 : closeInTimePrev
 ? 'rounded-2xl rounded-tl-md rounded-bl-sm'
 : closeInTimeNext
 ? 'rounded-2xl rounded-bl-md'
 : 'rounded-2xl rounded-bl-sm';

 const tickStatus = getMessageTickStatus(msg, currentUserId, otherUserId);
 const timeLabel = formatBubbleTime(msg.createdAt);
 const groupedReactions = groupReactions(msg.reactions, currentUserId);
 const isHighlighted = highlightedMsgId && String(msg._id) === String(highlightedMsgId);
 const isSwipingThis = swipingMsgId === msg._id;

 const setMsgRef = (el) => {
 if (!msg._id) return;
 const key = String(msg._id);
 if (el) {
 messageRefsMap.current.set(key, el);
 } else {
 messageRefsMap.current.delete(key);
 }
 };

 // Reusable quoted reply snippet block
 const renderReplyQuote = () => {
 if (!msg.replyTo?.content) return null;
 const quotedName =
 msg.replyTo.senderId && String(msg.replyTo.senderId) === currentUserId
 ? 'You'
 : msg.replyTo.senderName || otherUser?.name || 'Member';
 return (
 <button
 type="button"
 onClick={(e) => {
 e.stopPropagation();
 if (msg.replyTo.messageId) jumpToMessage(msg.replyTo.messageId);
 }}
 className={`w-full text-left mb-1.5 px-2.5 py-1.5 rounded-xl border-l-[3px] transition cursor-pointer ${
 isMe
 ? 'bg-white/75 border-brand-500 hover:bg-white'
 : 'bg-slate-50 border-brand-400 hover:bg-slate-100'
 }`}
 >
 <span className="block text-[10px] font-extrabold text-brand-700 truncate">
 {quotedName}
 </span>
 <span className="block text-[11px] text-slate-600 truncate">
 {msg.replyTo.content}
 </span>
 </button>
 );
 };

 // Reusable quick-reaction pills below a bubble
 const renderReactionsBar = () => {
 if (groupedReactions.length === 0 || msg.deletedForEveryone) return null;
 return (
 <div className={`flex flex-wrap items-center gap-1 mt-1 ${isMe ? 'justify-end' : 'justify-start'}`}>
 {groupedReactions.map((r) => (
 <button
 key={r.emoji}
 type="button"
 onClick={() => handleToggleReaction(msg, r.emoji)}
 className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[11px] border transition cursor-pointer active:scale-95 ${
 r.reactedByMe
 ? 'bg-brand-50 border-brand-300 text-brand-900 font-bold'
 : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
 }`}
 >
 <span>{r.emoji}</span>
 {r.count > 1 && <span className="text-[10px] font-bold">{r.count}</span>}
 </button>
 ))}
 </div>
 );
 };

 // Desktop hover actions pill (Reply, React, More)
 const renderHoverActions = () => {
 if (msg.messageType === 'system' || msg.deletedForEveryone || msg._optimisticStatus) return null;
 return (
 <div
 className={`hidden sm:flex items-center gap-0.5 opacity-0 group-hover/msg:opacity-100 focus-within:opacity-100 transition-opacity shrink-0 ${
 isMe ? 'order-first mr-1' : 'order-last ml-1'
 }`}
 >
 <button
 type="button"
 onClick={() => handleStartReply(msg)}
 title="Reply"
 aria-label="Reply to message"
 className="p-1.5 rounded-full text-slate-400 hover:text-brand-600 hover:bg-white border border-transparent hover:border-slate-200 transition cursor-pointer"
 >
 <Reply className="w-3.5 h-3.5" />
 </button>
 <button
 type="button"
 onClick={() => setActiveMessageAction(msg)}
 title="React or more actions"
 aria-label="React or message actions"
 className="p-1.5 rounded-full text-slate-400 hover:text-brand-600 hover:bg-white border border-transparent hover:border-slate-200 transition cursor-pointer"
 >
 <Smile className="w-3.5 h-3.5" />
 </button>
 </div>
 );
 };

 // 1. System Message
 if (msg.messageType === 'system') {
 return (
 <React.Fragment key={msg._id || i}>
 {showDateSeparator && (
 <div className="flex justify-center my-3">
 <span className="text-[10px] font-bold text-slate-500 bg-white border border-slate-200/90 px-3 py-0.5 rounded-full">
 {formatDateSeparator(msg.createdAt)}
 </span>
 </div>
 )}
 <div ref={setMsgRef} className="flex justify-center my-2.5">
 <span className="text-[11px] font-semibold text-slate-500 bg-slate-100/90 border border-slate-200 px-3.5 py-1 rounded-full">
 {msg.content}
 </span>
 </div>
 </React.Fragment>
 );
 }

 // Deleted for Everyone Tombstone Bubble (supports long-press / right-click / hover "Delete for Me")
 if (msg.deletedForEveryone) {
 return (
 <React.Fragment key={msg._id || i}>
 {showDateSeparator && (
 <div className="flex justify-center my-3">
 <span className="text-[10px] font-bold text-slate-500 bg-white border border-slate-200/90 px-3 py-0.5 rounded-full">
 {formatDateSeparator(msg.createdAt)}
 </span>
 </div>
 )}
 <div
 ref={setMsgRef}
 onTouchStart={(e) => handleBubbleTouchStart(e, msg)}
 onTouchMove={(e) => handleBubbleTouchMove(e, msg)}
 onTouchEnd={() => handleBubbleTouchEnd(msg)}
 onTouchCancel={() => handleBubbleTouchEnd(msg)}
 onContextMenu={(e) => {
 e.preventDefault();
 setActiveMessageAction(msg);
 }}
 className={`group/msg flex flex-col ${isMe ? 'items-end' : 'items-start'} ${
 closeInTimePrev ? 'mt-1' : 'mt-3'
 }`}
 >
 <div className={`flex items-center gap-1 ${isMe ? 'justify-end' : 'justify-start'}`}>
 <button
 type="button"
 onClick={() => setActiveMessageAction(msg)}
 title="Delete for me"
 aria-label="Remove deleted message"
 className={`hidden sm:flex p-1.5 rounded-full text-slate-400 hover:text-rose-600 hover:bg-white border border-transparent hover:border-slate-200 opacity-0 group-hover/msg:opacity-100 focus:opacity-100 transition cursor-pointer ${
 isMe ? 'order-first' : 'order-last'
 }`}
 >
 <Trash2 className="w-3.5 h-3.5" />
 </button>
 <div
 className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] italic text-slate-400 border select-none ${bubbleRadiusClass} ${
 isMe ? 'bg-brand-50/40 border-brand-200/60' : 'bg-white/80 border-slate-200'
 }`}
 >
 <Ban className="w-3 h-3 shrink-0" />
 <span>This message was deleted</span>
 <span className="text-[10px] not-italic text-slate-400 ml-1">{timeLabel}</span>
 </div>
 </div>
 </div>
 </React.Fragment>
 );
 }

 // Shared outer wrapper for Offer, Meetup, Voice, and Text bubbles
 const renderBubbleWrapper = (innerContent) => (
 <React.Fragment key={msg._id || i}>
 {showDateSeparator && (
 <div className="flex justify-center my-3">
 <span className="text-[10px] font-bold text-slate-500 bg-white border border-slate-200/90 px-3 py-0.5 rounded-full">
 {formatDateSeparator(msg.createdAt)}
 </span>
 </div>
 )}

 {showUnreadDivider && (
 <div className="flex items-center gap-3 my-3">
 <div className="flex-1 h-px bg-brand-200/90" />
 <span className="text-[10px] font-extrabold uppercase tracking-wider text-brand-700 bg-brand-50 border border-brand-200 px-3 py-0.5 rounded-full">
 {unreadDividerCount} Unread {unreadDividerCount === 1 ? 'Message' : 'Messages'}
 </span>
 <div className="flex-1 h-px bg-brand-200/90" />
 </div>
 )}

 <div
 ref={setMsgRef}
 onTouchStart={(e) => handleBubbleTouchStart(e, msg)}
 onTouchMove={(e) => handleBubbleTouchMove(e, msg)}
 onTouchEnd={() => handleBubbleTouchEnd(msg)}
 onTouchCancel={() => handleBubbleTouchEnd(msg)}
 onContextMenu={(e) => {
 if (msg._optimisticStatus) return;
 e.preventDefault();
 setActiveMessageAction(msg);
 }}
 className={`group/msg relative flex flex-col ${isMe ? 'items-end' : 'items-start'} ${
 closeInTimePrev ? 'mt-1' : 'mt-3'
 } transition-colors duration-300 rounded-2xl ${
 isHighlighted ? 'bg-brand-100/70 -mx-2 px-2 py-1' : ''
 }`}
 >
 {/* Swipe-to-Reply Indicator Icon */}
 {isSwipingThis && swipeOffset > 10 && (
 <div
 className="absolute left-1 top-1/2 -translate-y-1/2 w-7 h-7 rounded-full bg-brand-100 text-brand-700 flex items-center justify-center pointer-events-none"
 style={{ opacity: Math.min(1, swipeOffset / 44) }}
 >
 <Reply className="w-3.5 h-3.5" />
 </div>
 )}

 <div
 className={`flex items-center max-w-full ${isMe ? 'justify-end' : 'justify-start'}`}
 style={
 isSwipingThis && swipeOffset > 0
 ? { transform: `translateX(${swipeOffset}px)`, transition: 'none' }
 : { transform: 'translateX(0px)', transition: 'transform 160ms ease-out' }
 }
 >
 {renderHoverActions()}
 <div className="max-w-full">{innerContent}</div>
 </div>

 {renderReactionsBar()}

 {/* Failed Optimistic Retry Action */}
 {msg._optimisticStatus === 'failed' && (
 <button
 type="button"
 onClick={() =>
 dispatchTextMessage(msg.content, {
 retryTempId: msg._id,
 customReplyTarget: msg._retryReplyTarget,
 })
 }
 className="mt-1 text-[10px] font-bold text-rose-600 hover:underline flex items-center gap-1 cursor-pointer"
 >
 <RotateCcw className="w-3 h-3" />
 <span>Failed to send · Tap to retry</span>
 </button>
 )}
 </div>
 </React.Fragment>
 );

 // 2. Interactive Price Offer / Counter-Offer Card
 if (msg.messageType === 'offer') {
 const offerStatus = msg.offer?.status || 'pending';
 const offerVal = Number(msg.offer?.amount) || 0;
 const prevVal = Number(msg.offer?.previousAmount) || 0;
 const isCounterOffer = Boolean(msg.offer?.isCounter);
 const canRespondToThisOffer = !isMe && offerStatus === 'pending';

 return renderBubbleWrapper(
 <div
 className={`w-[280px] sm:w-[330px] max-w-[88vw] rounded-2xl overflow-hidden border bg-white text-slate-900 ${
 isMe ? 'border-brand-200/90' : 'border-slate-200'
 }`}
 >
 <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 bg-slate-50 border-b border-slate-100">
 <span className="text-[11px] font-bold text-slate-700 flex items-center gap-1.5">
 <Tag className="w-3.5 h-3.5 text-slate-500 shrink-0" />
 <span>{isCounterOffer ? 'Counter-Offer' : 'Price Offer'}</span>
 </span>
 <span
 className={`text-[10px] font-bold px-2 py-0.5 rounded-full uppercase tracking-wider ${
 offerStatus === 'accepted'
 ? 'bg-emerald-100 text-emerald-800'
 : offerStatus === 'declined'
 ? 'bg-rose-100 text-rose-700'
 : offerStatus === 'countered'
 ? 'bg-slate-200 text-slate-600'
 : 'bg-amber-100 text-amber-800'
 }`}
 >
 {offerStatus}
 </span>
 </div>

 <div className="p-3.5 space-y-3">
 <div>
 <span className="text-[10px] block text-slate-500 uppercase tracking-wider font-semibold">
 {isMe
 ? isCounterOffer
 ? 'You Countered'
 : 'You Offered'
 : isCounterOffer
 ? `${otherUser?.name || 'Counterparty'} Countered`
 : `${otherUser?.name || 'Buyer'} Offered`}
 </span>
 <div className="flex items-baseline gap-2 mt-0.5">
 <span className="text-xl font-black text-slate-900">
 ₦{offerVal.toLocaleString()}
 </span>
 <span className="text-[10px] font-bold text-slate-400">NGN</span>
 {isCounterOffer && prevVal > 0 && (
 <span className="text-[11px] text-slate-400 line-through">
 ₦{prevVal.toLocaleString()}
 </span>
 )}
 </div>
 {msg.offer?.note && (
 <p className="text-xs text-slate-600 mt-1 leading-snug">"{msg.offer.note}"</p>
 )}
 </div>

 {canRespondToThisOffer && (activeConversation?.listing?.price || 0) > 0 && (
 <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200/80 text-xs space-y-1">
 <div className="flex items-center gap-1.5 font-bold text-emerald-900 text-[11px]">
 <Sparkles className="w-3.5 h-3.5 text-emerald-600" />
 <span>AI Negotiation Tip</span>
 </div>
 <p className="text-[11px] text-emerald-900/90 leading-snug">
 {Math.round(((activeConversation.listing.price - offerVal) / activeConversation.listing.price) * 100) > 0
 ? `This is ${Math.round(((activeConversation.listing.price - offerVal) / activeConversation.listing.price) * 100)}% below the asking price of ₦${activeConversation.listing.price.toLocaleString()}. Suggested counter: ₦${Math.round(activeConversation.listing.price * 0.92).toLocaleString()}.`
 : `This meets or exceeds the asking price. Confirm a safe public meetup spot for physical inspection.`}
 </p>
 </div>
 )}

 {canRespondToThisOffer && (
 <div className="flex items-center gap-2 pt-1">
 <button
 type="button"
 onClick={() => handleRespondToOffer(msg._id, 'accept')}
 disabled={Boolean(offerActionPending[msg._id])}
 className="flex-1 py-2 px-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition flex items-center justify-center gap-1 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
 >
 <Check className="w-3.5 h-3.5" />
 <span>Accept</span>
 </button>

 <button
 type="button"
 onClick={() => {
 setCounterMessageId(msg._id);
 setCounterModalOpen(true);
 }}
 disabled={Boolean(offerActionPending[msg._id])}
 className="flex-1 py-2 px-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-200 text-xs font-bold transition flex items-center justify-center gap-1 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
 >
 <RotateCcw className="w-3.5 h-3.5" />
 <span>Counter</span>
 </button>

 <button
 type="button"
 onClick={() => handleRespondToOffer(msg._id, 'decline')}
 disabled={Boolean(offerActionPending[msg._id])}
 className="py-2 px-2.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-bold transition flex items-center justify-center cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
 title="Decline"
 >
 <X className="w-3.5 h-3.5" />
 </button>
 </div>
 )}

 {offerStatus === 'countered' && (
 <p className="text-[11px] text-slate-500 border-t border-slate-100 pt-2">
 Superseded by a new counter-offer below.
 </p>
 )}

 {offerStatus === 'accepted' && (
 <div className="space-y-2 pt-1 border-t border-slate-100">
 <div className="p-2 rounded-xl bg-emerald-50 border border-emerald-200 text-[11px] font-semibold text-emerald-800 flex items-center gap-1.5">
 <Sparkles className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
 <span>Deal agreed! Pick a safe public meetup spot below.</span>
 </div>

 {isListingSeller ? (
 isActiveListingSold ? (
 <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200 text-[11px] font-bold text-emerald-800">
 <CheckCircle className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
 <span>
 {activeConversation?.listing?.mode === 'service'
 ? 'Service Marked as Completed'
 : 'Listing Marked as Sold'}
 </span>
 </div>
 ) : (
 <button
 type="button"
 onClick={() =>
 handleMarkListingSold(
 activeConversation?.listing?._id,
 activeConversation?.listing?.mode
 )
 }
 className="w-full py-2 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer"
 >
 <CheckCircle className="w-3.5 h-3.5" />
 <span>
 {activeConversation?.listing?.mode === 'service'
 ? 'Mark Service as Completed'
 : 'Mark Listing as Sold'}
 </span>
 </button>
 )
 ) : (
 <button
 type="button"
 onClick={() => setReviewModalOpen(true)}
 className="w-full py-2 px-3 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer"
 >
 <Star className="w-3.5 h-3.5 fill-amber-500 text-amber-500" />
 <span>Leave Seller Feedback</span>
 </button>
 )}
 </div>
 )}

 <div className="flex items-center justify-end gap-1 text-[10px] text-slate-400">
 <span>{timeLabel}</span>
 {isMe && <MessageTicks status={tickStatus} />}
 </div>
 </div>
 </div>
 );
 }

 // 3. Safe Meetup Proposal Card (G16: confirm, share with someone you trust, check in)
 if (msg.messageType === 'meetup_proposal') {
 const meetup = msg.meetup || {};
 const meetupStatus = meetupStatusOf(meetup);
 const arrivals = Array.isArray(meetup.arrivals) ? meetup.arrivals : [];
 const myArrival = arrivals.find((a) => String(a.user?._id || a.user) === currentUserId);
 const whenLabel = formatMeetupTime(meetup.scheduledFor);
 const cardBusy = meetupBusyId === msg._id;
 const canAnswer = meetupStatus === 'proposed' && !isMe && !isSelfConversation && !msg._optimisticStatus;
 const amBuyer = !isConvSeller(activeConversation);
 const showFollowUp =
 amBuyer &&
 msg._id === latestAcceptedMeetupId &&
 !dismissedFollowUps.includes(msg._id) &&
 isMeetupFollowUpDue(meetup);
 const statusChip =
 meetupStatus === 'accepted'
 ? { label: 'Confirmed', cls: 'bg-emerald-600 text-white' }
 : meetupStatus === 'declined'
 ? { label: 'Declined', cls: 'bg-slate-200 text-slate-600' }
 : { label: 'Proposed', cls: 'bg-white text-emerald-800 border border-emerald-200' };
 return renderBubbleWrapper(
 <div className={`flex flex-col gap-1.5 ${isMe ? 'items-end' : 'items-start'}`}>
 <div
 className={`w-[270px] sm:w-[320px] max-w-[88vw] rounded-2xl overflow-hidden border bg-white text-slate-900 ${
 isMe ? 'border-brand-200/90' : 'border-slate-200'
 } ${meetupStatus === 'declined' ? 'opacity-75' : ''}`}
 >
 <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 bg-emerald-50/80 border-b border-emerald-100 text-xs font-bold text-emerald-900">
 <span className="flex items-center gap-1.5 min-w-0">
 <MapPin className="w-3.5 h-3.5 text-blue-500 shrink-0" />
 <span className="truncate">Safe meetup spot</span>
 </span>
 <span className={`shrink-0 px-2 py-0.5 rounded-full text-[10px] font-bold ${statusChip.cls}`}>{statusChip.label}</span>
 </div>

 <div className="p-3.5 space-y-2">
 <div className="space-y-0.5">
 <span className={`font-black text-sm text-slate-900 block ${meetupStatus === 'declined' ? 'line-through decoration-slate-400' : ''}`}>
 {meetup.spotName || 'Designated Public Location'}
 </span>
 {meetup.address && <span className="block text-xs text-slate-600">{meetup.address}</span>}
 {(whenLabel || meetup.distance) && (
 <span className="flex items-center gap-2 text-[11px] text-slate-500 font-semibold pt-0.5">
 {whenLabel && (
 <span className="inline-flex items-center gap-1">
 <Clock className="w-3 h-3 text-slate-400" />
 {whenLabel}
 </span>
 )}
 {meetup.distance && <span>{meetup.distance}</span>}
 </span>
 )}
 </div>

 {canAnswer && (
 <div className="grid grid-cols-2 gap-2 pt-1">
 <button
 type="button"
 disabled={cardBusy}
 onClick={() => handleRespondMeetup(msg, 'decline')}
 className="py-2 rounded-xl border border-slate-200 text-slate-700 text-xs font-bold hover:bg-slate-50 transition cursor-pointer disabled:opacity-60"
 >
 Decline
 </button>
 <button
 type="button"
 disabled={cardBusy}
 onClick={() => handleRespondMeetup(msg, 'accept')}
 className="py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition cursor-pointer disabled:opacity-60 inline-flex items-center justify-center gap-1"
 >
 {cardBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
 Accept
 </button>
 </div>
 )}
 {meetupStatus === 'proposed' && isMe && !isSelfConversation && (
 <p className="text-[11px] text-slate-500">Waiting for {otherUser?.name?.split(' ')[0] || 'them'} to confirm.</p>
 )}

 {meetupStatus === 'accepted' && (
 <div className="space-y-2 pt-1">
 <div className="grid grid-cols-2 gap-2">
 <button
 type="button"
 onClick={() => setShareMeetupMsg(msg)}
 className="py-2 rounded-xl border border-slate-200 text-slate-800 text-xs font-bold hover:bg-slate-50 transition cursor-pointer inline-flex items-center justify-center gap-1.5"
 >
 <Share2 className="w-3.5 h-3.5 text-slate-500" />
 Share meetup
 </button>
 <button
 type="button"
 disabled={Boolean(myArrival) || cardBusy || isSelfConversation}
 onClick={() => handleMeetupArrived(msg)}
 className={`py-2 rounded-xl text-xs font-bold transition inline-flex items-center justify-center gap-1.5 ${
 myArrival
 ? 'bg-emerald-50 text-emerald-800 border border-emerald-200 cursor-default'
 : 'bg-slate-900 hover:bg-slate-800 text-white cursor-pointer disabled:opacity-60'
 }`}
 >
 {cardBusy ? (
 <Loader2 className="w-3.5 h-3.5 animate-spin" />
 ) : myArrival ? (
 <Check className="w-3.5 h-3.5" />
 ) : (
 <Navigation className="w-3.5 h-3.5" />
 )}
 {myArrival ? 'Arrived' : "I've arrived"}
 </button>
 </div>
 {arrivals.length > 0 && (
 <div className="space-y-0.5">
 {arrivals.map((a) => (
 <p key={String(a.user?._id || a.user)} className="text-[11px] text-emerald-800 flex items-center gap-1">
 <CheckCircle2 className="w-3 h-3 text-emerald-600 shrink-0" />
 <span className="truncate">
 {String(a.user?._id || a.user) === currentUserId ? 'You' : a.name || 'They'} arrived
 {a.arrivedAt ? ` at ${new Date(a.arrivedAt).toLocaleTimeString('en-NG', { hour: 'numeric', minute: '2-digit', hour12: true })}` : ''}
 </span>
 </p>
 ))}
 </div>
 )}
 </div>
 )}

 <p className="text-[11px] text-slate-500 leading-relaxed pt-2 border-t border-slate-100">{sc.meetupCardNote}</p>

 <div className="flex items-center justify-end gap-1 text-[10px] text-slate-400">
 <span>{timeLabel}</span>
 {isMe && <MessageTicks status={tickStatus} />}
 </div>
 </div>
 </div>

 {showFollowUp && (
 <div className="w-[270px] sm:w-[320px] max-w-[88vw] px-3 py-2.5 rounded-2xl bg-white border border-slate-200 text-xs">
 <div className="flex items-center justify-between gap-2">
 <span className="font-bold text-slate-900">Did your meetup go well?</span>
 <button
 type="button"
 onClick={() => dismissFollowUp(msg._id)}
 aria-label="Dismiss"
 className="p-0.5 rounded-full text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition cursor-pointer"
 >
 <X className="w-3.5 h-3.5" />
 </button>
 </div>
 <div className="flex items-center gap-2 mt-2">
 {otherUserId && (
 <Link
 to={`/usr/${otherUserId}?review=1${activeListingId ? `&listingId=${encodeURIComponent(activeListingId)}` : ''}`}
 className="flex-1 inline-flex items-center justify-center gap-1 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold transition"
 >
 <Star className="w-3.5 h-3.5" />
 Leave a review
 </Link>
 )}
 {activeListingId && (
 <Link
 to={`/listing/${activeListingId}?report=1`}
 className="flex-1 inline-flex items-center justify-center gap-1 py-1.5 rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-50 font-bold transition"
 >
 <Flag className="w-3.5 h-3.5 text-slate-500" />
 Report an issue
 </Link>
 )}
 </div>
 </div>
 )}
 </div>
 );
 }

 // 3b. Trusted Logistics Agent Card (server-verified snapshot with 1-tap Call)
 if (msg.messageType === 'logistics_card' && msg.logisticsCard) {
 const card = msg.logisticsCard;
 const cleanTel = String(card.phone || '').replace(/[^\d+]/g, '');
 const scopeText =
 card.serviceScope === 'both'
 ? 'Local & Inter-State'
 : card.serviceScope === 'interstate'
 ? 'Inter-State'
 : 'Local Dispatch';

 return renderBubbleWrapper(
 <div className="max-w-[270px] sm:max-w-[300px] bg-white border border-slate-200 rounded-2xl p-3 space-y-2 text-left">
 <div className="flex items-center justify-between gap-2">
 <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-[10px] font-bold">
 <ShieldCheck className="w-3 h-3 text-emerald-600" />
 {card.badgeLabel || 'oBuy Vetted'}
 </span>
 <span className="text-[10px] font-semibold text-slate-500">{scopeText}</span>
 </div>

 <div className="flex items-start gap-2">
 <div className="w-8 h-8 rounded-xl bg-brand-50 border border-brand-200 text-brand-600 flex items-center justify-center shrink-0">
 <Truck className="w-4 h-4" />
 </div>
 <div className="min-w-0 flex-1">
 <p className="text-xs font-black text-slate-900 truncate">{card.name}</p>
 <p className="text-[11px] text-slate-500 truncate">
 {[card.baseCity, card.baseState].filter(Boolean).join(', ')}
 </p>
 {card.officeAddress && (
 <p className="text-[10px] text-slate-400 truncate mt-0.5">{card.officeAddress}</p>
 )}
 </div>
 </div>

 {card.priceGuide && (
 <p className="text-[11px] font-semibold text-slate-700 bg-slate-50 border border-slate-100 rounded-xl px-2.5 py-1.5">
 {card.priceGuide}
 </p>
 )}

 {cleanTel && (
 <a
 href={`tel:${cleanTel}`}
 onClick={() => {
 if (card.partnerId) API.post(`/logistics/${card.partnerId}/click`).catch(() => {});
 }}
 className="w-full inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-bold transition"
 >
 <Phone className="w-3.5 h-3.5" />
 <span>Call {card.phone}</span>
 </a>
 )}

 <div className="flex items-center justify-end gap-1 pt-0.5">
 <span className="text-[10px] text-slate-400">{timeLabel}</span>
 {isMe && <MessageTicks status={tickStatus} />}
 </div>
 </div>
 );
 }

 // 4. Phase 3 WhatsApp-Grade Voice Message Bubble (Waveform + 1x/1.5x/2x + Listened + Inline Ticks)
 if (msg.messageType === 'voice' && msg.voice?.url) {
 const playedList = Array.isArray(msg.voice.playedBy)
 ? msg.voice.playedBy.map((id) => String(id?._id || id))
 : [];
 const isPlayedByMe = Boolean(currentUserId && playedList.includes(currentUserId));
 const wasListenedByPartner = Boolean(
 otherUserId ? playedList.includes(otherUserId) : playedList.some((id) => id !== currentUserId)
 );

 return renderBubbleWrapper(
 <div className="space-y-1">
 {msg.replyTo?.content && (
 <div className={`max-w-[242px] sm:max-w-[272px] ${isMe ? 'ml-auto' : ''}`}>
 {renderReplyQuote()}
 </div>
 )}
 <VoiceMessageBubble
 messageId={msg._id}
 voice={msg.voice}
 isMe={isMe}
 timestamp={timeLabel}
 tickStatus={tickStatus}
 isSending={msg._optimisticStatus === 'sending'}
 isPlayed={isPlayedByMe}
 wasListenedByPartner={wasListenedByPartner}
 onPlayed={handleMarkVoicePlayed}
 bubbleRadiusClass={bubbleRadiusClass}
 />
 </div>
 );
 }

 // 5. Standard Text Bubble (Inline Timestamp + Ticks + Edited Tag + Reply Quote + Scam Guard)
 // One calm safety note per message: the server score wins; the client pattern covers older messages.
 const serverFlag = msg.safetyFlag?.level ? msg.safetyFlag : null;
 const legacySuspicious =
 !serverFlag &&
 !isMe &&
 msg.content &&
 LEGACY_SCAM_PATTERN.test(msg.content);
 const receiverSafetyNote = !isMe
 ? serverFlag
 ? safetyLang === 'en'
 ? serverFlag.message || chatFlagText(serverFlag, 'en')
 : chatFlagText(serverFlag, safetyLang)
 : legacySuspicious
 ? safetyLang === 'en'
 ? DEFAULT_SAFETY_NOTE
 : sc.chatHigh
 : ''
 : '';
 const senderSafetyNote = isMe && serverFlag ? (safetyLang === 'en' ? SENDER_SAFETY_NOTE : sc.chatSenderNote) : '';

 return renderBubbleWrapper(
 <div className={`flex flex-col ${isMe ? 'items-end' : 'items-start'}`}>
 <div
 className={`max-w-[82vw] sm:max-w-[440px] px-3 py-2 text-[13px] leading-relaxed whitespace-pre-wrap break-words border ${bubbleRadiusClass} ${
 isMe
 ? 'bg-brand-50 text-slate-900 border-brand-200/90'
 : 'bg-white text-slate-800 border-slate-200'
 } ${msg._optimisticStatus === 'failed' ? 'opacity-80 border-rose-300' : ''}`}
 >
 {renderReplyQuote()}
 <span>{msg.content}</span>
 <span className="inline-flex items-center gap-1 float-right ml-2.5 mt-1 text-[10px] text-slate-400 select-none leading-none">
 {msg.editedAt && <span className="italic">edited</span>}
 <span>{timeLabel}</span>
 {isMe && <MessageTicks status={tickStatus} />}
 </span>
 </div>

 {receiverSafetyNote && (
 <div className="mt-1.5 max-w-[82vw] sm:max-w-[420px] px-2.5 py-2 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-[11px] flex items-start gap-2">
 <ShieldAlert className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
 <span className="leading-snug flex-1">{receiverSafetyNote}</span>
 <SafetyLangToggle tone="amber" className="shrink-0 -my-0.5" />
 </div>
 )}
 {senderSafetyNote && (
 <span className="mt-1 max-w-[82vw] sm:max-w-[420px] text-[10px] text-slate-400 text-right leading-snug">
 {senderSafetyNote}
 </span>
 )}
 </div>
 );
 })
 )}

 {/* Live Typing / Recording Indicator Bubble */}
 {(partnerTyping || partnerRecording) && (
 <div className="mt-2.5 flex justify-start">
 <div className="inline-flex items-center gap-2 px-3 py-2 rounded-2xl rounded-bl-sm bg-white border border-slate-200 text-[11px] text-slate-500">
 {partnerRecording ? (
 <>
 <Mic className="w-3.5 h-3.5 text-brand-600 animate-pulse" />
 <span className="font-semibold text-brand-700">
 {otherUser?.name || 'Member'} is recording audio...
 </span>
 </>
 ) : (
 <>
 <span className="flex items-center gap-1">
 <span className="w-1.5 h-1.5 rounded-full bg-slate-400 animate-bounce [animation-delay:0ms]" />
 <span className="w-1.5 h-1.5 rounded-full bg-slate-400 animate-bounce [animation-delay:150ms]" />
 <span className="w-1.5 h-1.5 rounded-full bg-slate-400 animate-bounce [animation-delay:300ms]" />
 </span>
 <span className="text-slate-400 font-medium">typing...</span>
 </>
 )}
 </div>
 </div>
 )}
 <div ref={messagesEndRef} className="h-1" />
 </div>

 {/* Floating Scroll-to-Bottom Button with Unread Counter Badge */}
 {showScrollDown && (
 <button
 type="button"
 onClick={() => scrollToBottom(true)}
 aria-label="Scroll to latest messages"
 className="absolute right-4 bottom-24 z-20 w-10 h-10 rounded-full bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 flex items-center justify-center transition cursor-pointer active:scale-95"
 >
 <ArrowDown className="w-4 h-4" />
 {newMessagesBelow > 0 && (
 <span className="absolute -top-2 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-brand-600 text-white text-[10px] font-black flex items-center justify-center">
 {newMessagesBelow > 99 ? '99+' : newMessagesBelow}
 </span>
 )}
 </button>
 )}

 {/* TikTok Acceptance Action Bar */}
 {isPending && amIReceiver ? (
 <div className="p-4 bg-white border-t border-slate-200 space-y-3 shrink-0">
 <div className="text-center space-y-1">
 <p className="text-xs font-bold text-slate-800">
 Do you want to accept this message request from {otherUser?.name || 'this buyer'}?
 </p>
 <p className="text-[11px] text-slate-500">
 If you accept, they can message you freely and you can reply to negotiate your meetup.
 </p>
 </div>

 <div className="flex items-center justify-center gap-3">
 <button
 type="button"
 onClick={handleDeclineRequest}
 disabled={actionLoading}
 className="px-5 py-2.5 rounded-xl border border-slate-200 text-slate-700 text-xs font-bold hover:bg-slate-50 transition flex items-center gap-1.5 cursor-pointer"
 >
 <XCircle className="w-4 h-4 text-slate-400" />
 <span>Decline</span>
 </button>

 <button
 type="button"
 onClick={handleAcceptRequest}
 disabled={actionLoading}
 className="px-6 py-2.5 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-bold transition flex items-center gap-1.5 cursor-pointer"
 >
 <CheckCircle2 className="w-4 h-4" />
 <span>{actionLoading ? 'Accepting...' : 'Accept Request'}</span>
 </button>
 </div>
 </div>
 ) : isOtherUserBlocked ? (
 <div className="px-4 py-3 bg-white border-t border-slate-200 flex items-center justify-between gap-3 shrink-0">
 <p className="text-xs font-semibold text-slate-600 truncate">
 You blocked <span className="font-bold text-slate-900">{otherUser?.name || 'this user'}</span>.
 </p>
 <button
 type="button"
 onClick={handleUnblockUser}
 className="px-3.5 py-1.5 rounded-xl text-xs font-bold bg-brand-600 text-white hover:bg-brand-700 transition shrink-0 cursor-pointer"
 >
 Unblock
 </button>
 </div>
 ) : isDeclined ? (
 <div className="p-4 bg-slate-50 border-t border-slate-200 text-center space-y-1 shrink-0">
 <p className="text-xs font-bold text-slate-800">
 Message request declined
 </p>
 <p className="text-[11px] text-slate-500">
 This conversation is closed and no longer accepts new messages.
 </p>
 </div>
 ) : isSenderLimitReached ? (
 <div className="p-4 bg-amber-50/80 border-t border-amber-200 text-center space-y-1 shrink-0">
 <p className="text-xs font-bold text-amber-900">
 Message limit reached (5/5).
 </p>
 <p className="text-[11px] text-amber-700">
 Waiting for {otherUser?.name || 'the seller'} to accept your message request before sending more.
 </p>
 </div>
 ) : (
 /* WhatsApp-Smooth Composer + Reply/Edit Strip + Phase 3 Live-Waveform Voice Bar */
 <div
 className="px-3 pt-2 pb-2.5 bg-white border-t border-slate-200 space-y-2 shrink-0"
 style={{ paddingBottom: 'max(0.625rem, env(safe-area-inset-bottom, 0px))' }}
 >
 {/* Reply or Edit Banner */}
 {(replyTarget || editingMessage) && (
 <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-brand-50/80 border border-brand-200/80 border-l-4 border-l-brand-500">
 <div className="min-w-0 flex-1">
 <p className="text-[10px] font-extrabold text-brand-700 flex items-center gap-1">
 {editingMessage ? (
 <>
 <Pencil className="w-3 h-3 shrink-0" />
 <span>Editing message</span>
 </>
 ) : (
 <>
 <Reply className="w-3 h-3 shrink-0" />
 <span>
 Replying to{' '}
 {(replyTarget.sender?._id || replyTarget.sender)?.toString() === currentUserId
 ? 'yourself'
 : replyTarget.sender?.name || otherUser?.name || 'Member'}
 </span>
 </>
 )}
 </p>
 <p className="text-[11px] text-slate-700 truncate mt-0.5">
 {editingMessage ? editingMessage.content : getMessagePreview(replyTarget).label}
 </p>
 </div>
 <button
 type="button"
 onClick={() => {
 setReplyTarget(null);
 if (editingMessage) {
 setEditingMessage(null);
 setMessageText(drafts[activeConvId] || '');
 }
 }}
 aria-label="Cancel reply or edit"
 className="p-1 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer shrink-0"
 >
 <X className="w-4 h-4" />
 </button>
 </div>
 )}

 {/* Quick Action Chips Bar */}
 {!isRecording && !recordedPreview && (
 <div className="flex items-center gap-2 overflow-x-auto no-scrollbar text-xs">
 {canMakeOffer && (
 <button
 type="button"
 onClick={() => setMakeOfferModalOpen(true)}
 className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold border border-slate-200 text-[11px] shrink-0 transition cursor-pointer"
 >
 <Tag className="w-3 h-3 text-slate-600" />
 <span>Make Offer</span>
 </button>
 )}

 <button
 type="button"
 onClick={() => setMeetupModalOpen(true)}
 className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold border border-slate-200 text-[11px] shrink-0 transition cursor-pointer"
 >
 <MapPin className="w-3 h-3 text-blue-500" />
 <span>Suggest Meetup Spot</span>
 </button>

 {activeConversation?.listing?.mode !== 'service' && (
 <button
 type="button"
 onClick={() => setLogisticsSheetOpen(true)}
 className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold border border-slate-200 text-[11px] shrink-0 transition cursor-pointer"
 >
 <Truck className="w-3 h-3 text-brand-600" />
 <span>Logistics</span>
 </button>
 )}
 </div>
 )}

 {isRecording ? (
 /* Phase 3: Active Voice Recording Bar with Live Waveform + Pause/Resume + Preview + Send */
 <div className="flex items-center gap-2 bg-rose-50/90 border border-rose-200 rounded-2xl px-2.5 py-2">
 <button
 type="button"
 onClick={cancelVoiceRecording}
 aria-label="Discard voice recording"
 className="p-2 text-rose-600 hover:bg-rose-100 rounded-xl transition cursor-pointer shrink-0"
 title="Discard recording"
 >
 <Trash2 className="w-4 h-4" />
 </button>

 <div className="flex items-center gap-1.5 shrink-0">
 <span
 className={`w-2 h-2 rounded-full bg-rose-600 shrink-0 ${
 isRecordingPaused ? 'opacity-40' : 'animate-pulse'
 }`}
 />
 <span className="text-xs font-black text-rose-800 tabular-nums w-9">
 {formatVoiceDuration(recordingSeconds)}
 </span>
 </div>

 {/* Live Animated Mic Waveform Meter */}
 <div className="flex-1 h-7 flex items-center gap-[2px] min-w-0 overflow-hidden px-1">
 {(liveWaveform.length > 0 ? liveWaveform : Array(18).fill(0.18)).map((lvl, idx) => (
 <span
 key={idx}
 style={{ height: `${Math.max(20, Math.round(lvl * 100))}%` }}
 className="flex-1 rounded-full bg-rose-400/90 transition-all duration-75"
 />
 ))}
 </div>

 {/* Pause / Resume Button */}
 <button
 type="button"
 onClick={togglePauseRecording}
 aria-label={isRecordingPaused ? 'Resume recording' : 'Pause recording'}
 title={isRecordingPaused ? 'Resume recording' : 'Pause recording'}
 className="p-2 bg-white hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-xl transition cursor-pointer shrink-0"
 >
 {isRecordingPaused ? <Mic className="w-4 h-4" /> : <Pause className="w-4 h-4" />}
 </button>

 {/* Stop & Listen Preview Button */}
 <button
 type="button"
 onClick={stopAndPreviewRecording}
 aria-label="Preview before sending"
 title="Listen before sending"
 className="p-2 bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 rounded-xl transition cursor-pointer shrink-0"
 >
 <Play className="w-4 h-4" />
 </button>

 <button
 type="button"
 onClick={stopAndSendRecording}
 aria-label="Send voice message"
 className="px-3 py-2 bg-brand-600 hover:bg-brand-700 text-white rounded-xl text-xs font-bold flex items-center gap-1 transition cursor-pointer shrink-0"
 >
 <Send className="w-3.5 h-3.5" />
 <span className="hidden sm:inline">Send</span>
 </button>
 </div>
 ) : recordedPreview ? (
 /* Phase 3: Voice Note Preview Bar (Listen Back Before Sending) */
 <div className="flex items-center gap-2 bg-brand-50/90 border border-brand-200 rounded-2xl px-2.5 py-2">
 <audio
 ref={previewAudioRef}
 src={recordedPreview.url}
 onEnded={() => setPreviewPlaying(false)}
 onPause={() => setPreviewPlaying(false)}
 playsInline
 className="hidden"
 />
 <button
 type="button"
 onClick={() => {
 setRecordedPreview(null);
 setPreviewPlaying(false);
 }}
 aria-label="Discard recorded voice note"
 title="Discard"
 className="p-2 text-rose-600 hover:bg-rose-100 rounded-xl transition cursor-pointer shrink-0"
 >
 <Trash2 className="w-4 h-4" />
 </button>

 <button
 type="button"
 onClick={togglePreviewPlayback}
 aria-label={previewPlaying ? 'Pause preview' : 'Play preview'}
 className="w-8 h-8 rounded-full bg-brand-600 hover:bg-brand-700 text-white flex items-center justify-center shrink-0 transition cursor-pointer"
 >
 {previewPlaying ? (
 <Pause className="w-3.5 h-3.5 fill-current" />
 ) : (
 <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
 )}
 </button>

 <div className="flex-1 h-7 flex items-center gap-[2px] min-w-0 px-1">
 {recordedPreview.waveform.map((amp, idx) => (
 <span
 key={idx}
 style={{ height: `${Math.max(22, Math.round(amp * 100))}%` }}
 className="flex-1 rounded-full bg-brand-400"
 />
 ))}
 </div>

 <span className="text-[11px] font-bold text-brand-800 tabular-nums shrink-0">
 {formatVoiceDuration(recordedPreview.duration)}
 </span>

 <button
 type="button"
 onClick={handleSendRecordedPreview}
 disabled={uploadingVoice}
 aria-label="Send previewed voice note"
 className="px-3.5 py-2 bg-brand-600 hover:bg-brand-700 disabled:opacity-50 text-white rounded-xl text-xs font-bold flex items-center gap-1 transition cursor-pointer shrink-0"
 >
 <Send className="w-3.5 h-3.5" />
 <span>Send</span>
 </button>
 </div>
 ) : (
 <form onSubmit={handleSendMessage} className="flex items-end gap-2">
 <div className="flex-1 flex items-end gap-2 bg-slate-100 rounded-2xl p-1.5 focus-within:bg-white focus-within:ring-2 focus-within:ring-brand-100 focus-within:border-brand-300 border border-slate-200 transition">
 <textarea
 ref={textareaRef}
 rows={1}
 value={messageText}
 onChange={handleMessageInputChange}
 onKeyDown={handleComposerKeyDown}
 placeholder={
 editingMessage
 ? 'Edit your message...'
 : `Message ${otherUser?.name || 'user'}...`
 }
 className="flex-1 bg-transparent border-none text-xs text-slate-800 px-3 py-1.5 focus:outline-none resize-none max-h-[120px] leading-relaxed"
 />
 {messageText.trim() ? (
 <button
 type="submit"
 onMouseDown={(e) => e.preventDefault()}
 aria-label={editingMessage ? 'Save edited message' : 'Send message'}
 className="p-2 bg-brand-600 hover:bg-brand-700 text-white rounded-xl transition shrink-0 cursor-pointer active:scale-95"
 >
 {editingMessage ? <Check className="w-4 h-4" /> : <Send className="w-4 h-4" />}
 </button>
 ) : (
 <button
 type="button"
 onClick={startVoiceRecording}
 disabled={uploadingVoice}
 aria-label="Record voice message"
 title="Record voice message"
 className="p-2 bg-brand-600 hover:bg-brand-700 disabled:opacity-50 text-white rounded-xl transition shrink-0 cursor-pointer active:scale-95"
 >
 {uploadingVoice ? (
 <Loader2 className="w-4 h-4 animate-spin" />
 ) : (
 <Mic className="w-4 h-4" />
 )}
 </button>
 )}
 </div>
 </form>
 )}
 </div>
 )}
 </>
 ) : loadingDraftListing ? (
 <div className="flex-1 flex flex-col items-center justify-center p-6 text-slate-400 space-y-3">
 <Loader2 className="w-6 h-6 text-brand-500 animate-spin" />
 <p className="text-xs font-semibold text-slate-500">Preparing chat...</p>
 </div>
 ) : (
 <div className="flex-1 flex flex-col items-center justify-center p-6 text-slate-400 space-y-3">
 <div className="w-14 h-14 rounded-2xl bg-brand-50 border border-brand-200/80 text-brand-500 flex items-center justify-center">
 <MessageSquare className="w-7 h-7" />
 </div>
 <div className="text-center space-y-1">
 <p className="text-sm font-bold text-slate-700">Your oBuy Inbox</p>
 <p className="text-xs text-slate-400">
 Select a conversation from the left to negotiate, send voice notes, and arrange safe meetups.
 </p>
 </div>
 </div>
 )}
 </section>
 </div>

 {/* Make In-Chat Offer Sheet / Modal */}
 <ResponsiveSheet
 open={makeOfferModalOpen}
 onClose={() => setMakeOfferModalOpen(false)}
 title="Make a Price Offer"
 maxWidth="max-w-md"
 showDefaultHeader={false}
 headerSlot={
 <div className="flex items-center justify-between border-b border-slate-100 px-5 sm:px-6 py-3.5">
 <div className="flex items-center gap-2">
 <Tag className="w-5 h-5 text-brand-600" />
 <h3 className="text-base font-black text-slate-900">Make a Price Offer</h3>
 </div>
 <button
 type="button"
 onClick={() => setMakeOfferModalOpen(false)}
 className="p-1 rounded-full text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
 >
 <X className="w-4 h-4" />
 </button>
 </div>
 }
 bodyClassName="p-5 sm:p-6 space-y-5"
 >

 <form onSubmit={handleMakeOffer} className="space-y-4">
 <div className="p-3.5 bg-slate-50 rounded-2xl border border-slate-100 flex items-center justify-between">
 <div>
 <span className="text-[10px] uppercase font-bold text-slate-400 block">Listing Price</span>
 <span className="text-base font-black text-slate-900">
 ₦{listingPrice.toLocaleString()} NGN
 </span>
 </div>
 <span className="text-xs font-bold text-brand-700 bg-brand-50 px-2.5 py-1 rounded-lg border border-brand-100">
 Offers Welcome
 </span>
 </div>

 {/* Quick % Discount Chips */}
 {listingPrice > 0 && (
 <div>
 <label className="block text-[11px] font-bold text-slate-600 mb-1.5">
 Quick Preset Discounts
 </label>
 <div className="grid grid-cols-3 gap-2">
 {[5, 10, 15].map((pct) => {
 const discountedVal = Math.round(listingPrice * (1 - pct / 100));
 return (
 <button
 key={pct}
 type="button"
 onClick={() => setOfferAmount(discountedVal.toString())}
 className="p-2 rounded-xl border border-slate-200 text-center hover:bg-brand-50 hover:border-brand-200 transition cursor-pointer"
 >
 <span className="block text-[10px] font-bold text-brand-600">{pct}% Off</span>
 <span className="text-xs font-black text-slate-900">
 ₦{discountedVal.toLocaleString()}
 </span>
 </button>
 );
 })}
 </div>
 </div>
 )}

 {/* Custom Naira Amount */}
 <div>
 <label className="block text-xs font-bold text-slate-700 mb-1">
 Your Offer Amount (₦ NGN)
 </label>
 <div className="relative">
 <span className="absolute left-3.5 top-2.5 text-sm font-bold text-slate-400">₦</span>
 <input
 type="number"
 value={offerAmount}
 onChange={(e) => setOfferAmount(e.target.value)}
 placeholder="e.g. 150000"
 required
 min="1"
 className="w-full text-xs font-bold pl-8 pr-3 py-2.5 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-brand-200"
 />
 </div>
 </div>

 {/* Optional Note */}
 <div>
 <label className="block text-xs font-bold text-slate-700 mb-1">
 Optional Note to Seller
 </label>
 <input
 type="text"
 value={offerNote}
 onChange={(e) => setOfferNote(e.target.value)}
 placeholder="e.g. Ready to meet today at the mall with cash/transfer."
 className="w-full text-xs border border-slate-300 rounded-xl p-2.5 focus:outline-none focus:ring-2 focus:ring-brand-200"
 />
 </div>

 <div className="flex items-center justify-end gap-2 pt-2">
 <button
 type="button"
 onClick={() => setMakeOfferModalOpen(false)}
 className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-bold text-slate-700 hover:bg-slate-50 transition"
 >
 Cancel
 </button>
 <button
 type="submit"
 disabled={offerSubmitting || !offerAmount}
 className="px-5 py-2 rounded-xl bg-brand-600 hover:bg-brand-700 disabled:opacity-50 text-white text-xs font-bold transition flex items-center gap-1.5 cursor-pointer "
 >
 <Tag className="w-3.5 h-3.5" />
 <span>{offerSubmitting ? 'Sending...' : 'Send Price Offer'}</span>
 </button>
 </div>
 </form>
 </ResponsiveSheet>

 {/* Counter Offer Sheet / Modal */}
 <ResponsiveSheet
 open={counterModalOpen}
 onClose={() => setCounterModalOpen(false)}
 title="Propose Counter Offer"
 maxWidth="max-w-sm"
 showDefaultHeader={false}
 headerSlot={
 <div className="flex items-center justify-between border-b border-slate-100 px-5 sm:px-6 py-3.5">
 <div className="flex items-center gap-2">
 <RotateCcw className="w-5 h-5 text-amber-500" />
 <h3 className="text-base font-black text-slate-900">Propose Counter Offer</h3>
 </div>
 <button
 type="button"
 onClick={() => setCounterModalOpen(false)}
 className="p-1 rounded-full text-slate-400 hover:text-slate-700 cursor-pointer"
 >
 <X className="w-4 h-4" />
 </button>
 </div>
 }
 bodyClassName="p-5 sm:p-6 space-y-4"
 >

 <form onSubmit={handleCounterOfferSubmit} className="space-y-4">
 <div>
 <label className="block text-xs font-bold text-slate-700 mb-1">
 Counter Amount (₦ NGN)
 </label>
 <div className="relative">
 <span className="absolute left-3.5 top-2.5 text-sm font-bold text-slate-400">₦</span>
 <input
 type="number"
 value={counterAmount}
 onChange={(e) => setCounterAmount(e.target.value)}
 placeholder="e.g. 175000"
 required
 min="1"
 className="w-full text-xs font-bold pl-8 pr-3 py-2.5 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-amber-200"
 />
 </div>
 </div>

 <div className="flex items-center justify-end gap-2 pt-2">
 <button
 type="button"
 onClick={() => setCounterModalOpen(false)}
 className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-bold text-slate-700 hover:bg-slate-50 transition"
 >
 Cancel
 </button>
 <button
 type="submit"
 disabled={counterSubmitting || !counterAmount}
 className="px-5 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 disabled:opacity-50 text-slate-900 text-xs font-bold transition flex items-center gap-1.5 cursor-pointer "
 >
 <RotateCcw className="w-3.5 h-3.5" />
 <span>{counterSubmitting ? 'Proposing...' : 'Send Counter Offer'}</span>
 </button>
 </div>
 </form>
 </ResponsiveSheet>

 {/* G16 Share meetup with someone you trust */}
 <ResponsiveSheet
 open={Boolean(shareMeetupMsg)}
 onClose={() => setShareMeetupMsg(null)}
 title="Share meetup"
 description="Let someone you trust know where you are going"
 maxWidth="max-w-md"
 bodyClassName="px-5 pt-3 pb-6 sm:p-6 space-y-4"
 >
 {shareMeetupMsg && (
 <>
 <p className="p-3 rounded-2xl bg-slate-50 border border-slate-200 text-xs text-slate-700 leading-relaxed select-text break-words">
 {buildMeetupSummary(shareMeetupMsg)}
 </p>
 <div className={`grid gap-2 ${typeof navigator !== 'undefined' && navigator.share ? 'grid-cols-3' : 'grid-cols-2'}`}>
 {typeof navigator !== 'undefined' && navigator.share && (
 <button
 type="button"
 onClick={() => handleNativeShareMeetup(shareMeetupMsg)}
 className="py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 transition cursor-pointer"
 >
 <Share2 className="w-3.5 h-3.5" />
 Share
 </button>
 )}
 <a
 href={`https://wa.me/?text=${encodeURIComponent(buildMeetupSummary(shareMeetupMsg))}`}
 target="_blank"
 rel="noopener noreferrer"
 onClick={() => setShareMeetupMsg(null)}
 className="py-2.5 rounded-xl border border-slate-200 text-slate-800 hover:bg-slate-50 text-xs font-bold inline-flex items-center justify-center gap-1.5 transition"
 >
 <MessageSquare className="w-3.5 h-3.5 text-emerald-600" />
 WhatsApp
 </a>
 <button
 type="button"
 onClick={() => handleCopyMeetup(shareMeetupMsg)}
 className="py-2.5 rounded-xl border border-slate-200 text-slate-800 hover:bg-slate-50 text-xs font-bold inline-flex items-center justify-center gap-1.5 transition cursor-pointer"
 >
 <Copy className="w-3.5 h-3.5 text-slate-500" />
 Copy
 </button>
 </div>
 </>
 )}
 </ResponsiveSheet>

 {/* Smart Geo-AI Safe Meetup Spot Sheet / Modal */}
 <ResponsiveSheet
 open={meetupModalOpen}
 onClose={() => setMeetupModalOpen(false)}
 title="Smart Safe Meetup Finder"
 description="AI-powered open-space exchange venues near you"
 maxWidth="max-w-lg"
 showDefaultHeader={false}
 headerSlot={
 <div className="flex items-center justify-between border-b border-slate-100 px-5 sm:px-6 py-3.5">
 <div className="flex items-center gap-2">
 <Compass className="w-5 h-5 text-blue-500 animate-pulse" />
 <div>
 <h3 className="text-base font-black text-slate-900">Smart Safe Meetup Finder</h3>
 <span className="text-[10px] text-slate-400 block font-medium">
 AI-powered open-space exchange venues near you
 </span>
 </div>
 </div>
 <button
 type="button"
 onClick={() => setMeetupModalOpen(false)}
 className="p-1 rounded-full text-slate-400 hover:text-slate-700 cursor-pointer"
 >
 <X className="w-4 h-4" />
 </button>
 </div>
 }
 bodyClassName="p-5 sm:p-6 space-y-4"
 >

 {/* Item Notice (clean, without parking space tag) */}
 <div className="p-3 bg-slate-50 border border-slate-200 rounded-2xl text-xs space-y-1">
 <div className="font-bold text-slate-900 truncate">
 Trading: {activeConversation?.listing?.title || 'Marketplace Item'}
 </div>
 <p className="text-[11px] text-slate-600">
 Select a well-known public exchange spot nearby so both parties can inspect safely before payment.
 </p>
 </div>

 {/* Optional meetup time (shown on the card and in the shared summary) */}
 <label className="flex items-center justify-between gap-3 text-xs">
 <span className="font-semibold text-slate-600 flex items-center gap-1.5 shrink-0">
 <Clock className="w-3.5 h-3.5 text-slate-400" />
 When <span className="font-normal text-slate-400">(optional)</span>
 </span>
 <input
 type="datetime-local"
 value={meetupWhen}
 min={new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16)}
 onChange={(e) => setMeetupWhen(e.target.value)}
 className="min-w-0 flex-1 max-w-[220px] px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-slate-800 text-xs focus:outline-none focus:border-slate-400"
 />
 </label>

 {/* Location Status & Fallback Search Bar */}
 <div className="space-y-2">
 <div className="flex items-center justify-between text-xs gap-2">
 <span className="text-slate-500 font-semibold flex items-center gap-1.5 min-w-0">
 <MapPin className="w-3.5 h-3.5 text-blue-500 shrink-0" />
 <span className="truncate">
 {locationStatus === 'detecting'
 ? 'Detecting GPS location...'
 : locationStatus === 'gps'
 ? 'GPS Active (Vetted spots nearby)'
 : locationStatus === 'manual' && manualLocationInput.trim()
 ? `Showing spots near ${manualLocationInput.trim()}`
 : locationStatus === 'denied'
 ? `GPS blocked - using ${activeConversation?.listing?.location?.city || user?.location?.city || 'Nigeria'}`
 : `Using city: ${activeConversation?.listing?.location?.city || user?.location?.city || 'Nigeria'}`}
 </span>
 </span>
 <div className="flex items-center gap-2 shrink-0">
 {locationStatus === 'denied' && (
 <button
 type="button"
 onClick={() => openRecoveryGuide('geolocation', () => fetchSmartSafeSpots())}
 className="text-[11px] font-bold text-rose-600 hover:text-rose-800 transition cursor-pointer"
 >
 Unlock GPS
 </button>
 )}
 <button
 type="button"
 onClick={() => fetchSmartSafeSpots()}
 disabled={loadingSmartSpots}
 className="text-[11px] font-bold text-slate-700 hover:text-slate-950 transition cursor-pointer"
 >
 Refresh
 </button>
 </div>
 </div>

 {/* Manual search input */}
 <form
 onSubmit={(e) => {
 e.preventDefault();
 if (manualLocationInput.trim()) {
 fetchSmartSafeSpots(manualLocationInput.trim());
 }
 }}
 className="flex items-center gap-2"
 >
 <div className="relative flex-1">
 <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-3" />
 <input
 type="text"
 value={manualLocationInput}
 onChange={(e) => setManualLocationInput(e.target.value)}
 placeholder="Search junction, landmark, or city (e.g. Ikeja, Wuse 2, Benin City)..."
 className="w-full text-xs pl-8 pr-3 py-2 rounded-xl border border-slate-200 focus:outline-none focus:border-brand-500 focus:ring-1 focus:ring-brand-500"
 />
 </div>
 <button
 type="submit"
 disabled={loadingSmartSpots || !manualLocationInput.trim()}
 className="px-3 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold transition disabled:opacity-50 cursor-pointer"
 >
 Find
 </button>
 </form>
 </div>

 {/* List of Recommended Spots */}
 <div className="flex-1 overflow-y-auto space-y-2.5 pr-1 max-h-[350px]">
 {loadingSmartSpots ? (
 <div className="py-12 flex flex-col items-center justify-center space-y-2 text-slate-500 text-xs">
 <Loader2 className="w-6 h-6 animate-spin text-brand-600" />
 <span>Analyzing nearby open plazas, CCTV zones, and car parking...</span>
 </div>
 ) : smartSpots.length > 0 ? (
 smartSpots.map((spot, idx) => (
 <div
 key={idx}
 className="p-3.5 rounded-2xl border border-slate-200 hover:border-brand-300 bg-white space-y-2.5 transition"
 >
 <div className="flex items-start justify-between gap-2">
 <div className="space-y-0.5 min-w-0">
 <span className="text-xs font-black text-slate-900 flex items-center gap-1.5">
 <MapPin className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
 <span className="truncate">{spot.name}</span>
 </span>
 <span className="text-[11px] text-slate-500 block pl-5">{spot.address}</span>
 </div>
 {spot.distance && (
 <span className="text-[10px] text-slate-500 font-semibold shrink-0">{spot.distance}</span>
 )}
 </div>

 {/* Action button */}
 <div className="flex items-center justify-end pt-2 border-t border-slate-100">
 <button
 type="button"
 onClick={() => handleSendMeetupProposal(spot)}
 disabled={meetupSubmitting}
 className="px-4 py-1.5 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-bold transition flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
 >
 <Check className="w-3.5 h-3.5" />
 <span>Suggest This Spot</span>
 </button>
 </div>
 </div>
 ))
 ) : (
 <div className="py-8 text-center text-xs text-slate-500 space-y-2">
 <p>No open-space spots detected yet.</p>
 <button
 type="button"
 onClick={() => fetchSmartSafeSpots()}
 className="px-3 py-1.5 rounded-xl bg-brand-600 text-white text-xs font-bold"
 >
 Retry Location
 </button>
 </div>
 )}
 </div>

 <div className="flex justify-end pt-2 border-t border-slate-100">
 <button
 type="button"
 onClick={() => setMeetupModalOpen(false)}
 className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-bold text-slate-700 hover:bg-slate-50 transition cursor-pointer"
 >
 Close
 </button>
 </div>
 </ResponsiveSheet>

 {/* Leave Seller Feedback Sheet / Modal */}
 <ResponsiveSheet
 open={reviewModalOpen}
 onClose={() => setReviewModalOpen(false)}
 title="Leave Seller Feedback"
 maxWidth="max-w-md"
 showDefaultHeader={false}
 headerSlot={
 <div className="flex items-center justify-between border-b border-slate-100 px-5 sm:px-6 py-3.5">
 <div className="flex items-center gap-2">
 <Star className="w-5 h-5 text-amber-500 fill-amber-500" />
 <h3 className="text-base font-black text-slate-900">Leave Seller Feedback</h3>
 </div>
 <button
 type="button"
 onClick={() => setReviewModalOpen(false)}
 className="p-1 rounded-full text-slate-400 hover:text-slate-700 cursor-pointer"
 >
 <X className="w-4 h-4" />
 </button>
 </div>
 }
 bodyClassName="p-5 sm:p-6 space-y-4"
 >

 <p className="text-xs text-slate-500">
 Share your honest experience with {otherUser?.name || 'the seller'}. This directly updates their public reputation score and 12-month scorecard.
 </p>

 <form onSubmit={handleSubmitReview} className="space-y-4">
 {/* Overall Experience Type */}
 <div className="space-y-1.5">
 <label className="text-xs font-bold text-slate-700">Overall Rating</label>
 <div className="grid grid-cols-3 gap-2">
 <button
 type="button"
 onClick={() => {
 setReviewType('positive');
 setReviewStars(5);
 setReviewAccuracy(5);
 setReviewCommunication(5);
 setReviewPunctuality(5);
 }}
 className={`py-2 px-3 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer ${
 reviewType === 'positive'
 ? 'border-emerald-500 bg-emerald-50 text-emerald-700'
 : 'border-slate-200 text-slate-600 hover:bg-slate-50'
 }`}
 >
 <ThumbsUp className="w-3.5 h-3.5" />
 <span>Positive</span>
 </button>
 <button
 type="button"
 onClick={() => {
 setReviewType('neutral');
 setReviewStars(3);
 setReviewAccuracy(3);
 setReviewCommunication(3);
 setReviewPunctuality(3);
 }}
 className={`py-2 px-3 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer ${
 reviewType === 'neutral'
 ? 'border-amber-500 bg-amber-50 text-amber-700'
 : 'border-slate-200 text-slate-600 hover:bg-slate-50'
 }`}
 >
 <Minus className="w-3.5 h-3.5" />
 <span>Neutral</span>
 </button>
 <button
 type="button"
 onClick={() => {
 setReviewType('negative');
 setReviewStars(1);
 setReviewAccuracy(1);
 setReviewCommunication(1);
 setReviewPunctuality(1);
 }}
 className={`py-2 px-3 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer ${
 reviewType === 'negative'
 ? 'border-rose-500 bg-rose-50 text-rose-700'
 : 'border-slate-200 text-slate-600 hover:bg-slate-50'
 }`}
 >
 <ThumbsDown className="w-3.5 h-3.5" />
 <span>Negative</span>
 </button>
 </div>
 </div>

 {/* Star Rating */}
 <div className="space-y-1.5">
 <label className="text-xs font-bold text-slate-700">Star Rating ({reviewStars} / 5)</label>
 <div className="flex items-center gap-1.5">
 {[1, 2, 3, 4, 5].map((starVal) => (
 <button
 key={starVal}
 type="button"
 onClick={() => {
 setReviewStars(starVal);
 setReviewType(starVal >= 4 ? 'positive' : starVal === 3 ? 'neutral' : 'negative');
 }}
 className="p-1 cursor-pointer transition hover:scale-110"
 >
 <Star
 className={`w-6 h-6 ${
 starVal <= reviewStars
 ? 'fill-amber-400 text-amber-400'
 : 'text-slate-200'
 }`}
 />
 </button>
 ))}
 </div>
 </div>

 {/* Detailed Breakdown */}
 <div className="p-3 rounded-2xl bg-slate-50 border border-slate-100 space-y-2.5">
 <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block">
 Detailed Criteria
 </span>
 <div className="flex items-center justify-between text-xs">
 <span className="text-slate-700 font-medium">Item Description Accuracy</span>
 <div className="flex gap-1">
 {[1, 2, 3, 4, 5].map((s) => (
 <button
 key={s}
 type="button"
 onClick={() => setReviewAccuracy(s)}
 className={`w-5 h-5 rounded text-[10px] font-bold ${
 s <= reviewAccuracy ? 'bg-brand-600 text-white' : 'bg-slate-200 text-slate-600'
 }`}
 >
 {s}
 </button>
 ))}
 </div>
 </div>
 <div className="flex items-center justify-between text-xs">
 <span className="text-slate-700 font-medium">Communication</span>
 <div className="flex gap-1">
 {[1, 2, 3, 4, 5].map((s) => (
 <button
 key={s}
 type="button"
 onClick={() => setReviewCommunication(s)}
 className={`w-5 h-5 rounded text-[10px] font-bold ${
 s <= reviewCommunication ? 'bg-brand-600 text-white' : 'bg-slate-200 text-slate-600'
 }`}
 >
 {s}
 </button>
 ))}
 </div>
 </div>
 <div className="flex items-center justify-between text-xs">
 <span className="text-slate-700 font-medium">Punctuality</span>
 <div className="flex gap-1">
 {[1, 2, 3, 4, 5].map((s) => (
 <button
 key={s}
 type="button"
 onClick={() => setReviewPunctuality(s)}
 className={`w-5 h-5 rounded text-[10px] font-bold ${
 s <= reviewPunctuality ? 'bg-brand-600 text-white' : 'bg-slate-200 text-slate-600'
 }`}
 >
 {s}
 </button>
 ))}
 </div>
 </div>
 </div>

 {/* Comments Textarea */}
 <div className="space-y-1.5">
 <label className="text-xs font-bold text-slate-700">Detailed Feedback</label>
 <textarea
 value={reviewComment}
 onChange={(e) => setReviewComment(e.target.value)}
 placeholder="Describe the transaction, punctuality, and item condition..."
 rows={3}
 required
 className="w-full text-xs rounded-2xl border border-slate-200 p-3 focus:outline-none focus:border-brand-500 focus:ring-1 focus:ring-brand-500"
 />
 </div>

 {/* Submit Buttons */}
 <div className="flex items-center justify-end gap-2 pt-2">
 <button
 type="button"
 onClick={() => setReviewModalOpen(false)}
 className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-bold text-slate-700 hover:bg-slate-50 transition cursor-pointer"
 >
 Cancel
 </button>
 <button
 type="submit"
 disabled={reviewSubmitting || !reviewComment.trim()}
 className="px-5 py-2 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-bold transition disabled:opacity-50 cursor-pointer"
 >
 {reviewSubmitting ? 'Submitting...' : 'Submit Feedback'}
 </button>
 </div>
 </form>
 </ResponsiveSheet>

 {/* AI Deal Safety Checklist Sheet / Modal */}
 <ResponsiveSheet
 open={aiSafetyModalOpen}
 onClose={() => setAiSafetyModalOpen(false)}
 title="AI Deal Safety & Inspection Checklist"
 maxWidth="max-w-lg"
 showDefaultHeader={false}
 headerSlot={
 <div className="flex items-center justify-between border-b border-slate-100 px-5 sm:px-6 py-3.5">
 <div className="flex items-center gap-2.5">
 <div className="w-8 h-8 rounded-xl bg-brand-600 text-white flex items-center justify-center shrink-0">
 <Sparkles className="w-4 h-4 text-amber-300" />
 </div>
 <div>
 <h3 className="font-black text-slate-900 text-sm">AI Deal Safety & Inspection Checklist</h3>
 <p className="text-[11px] text-slate-500">
 Smart precautions tailored to this {activeConversation?.listing?.category || 'item'}
 </p>
 </div>
 </div>
 <button
 type="button"
 onClick={() => setAiSafetyModalOpen(false)}
 className="p-1.5 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded-lg transition cursor-pointer"
 >
 <X className="w-5 h-5" />
 </button>
 </div>
 }
 bodyClassName="p-5 sm:p-6 space-y-5"
 >

 <div className="space-y-3.5 text-xs">
 <div className="p-3 bg-brand-50 border border-brand-100 rounded-2xl flex items-center justify-between text-brand-950">
 <div className="truncate">
 <span className="font-bold block truncate">{activeConversation?.listing?.title || 'Item'}</span>
 <span className="text-[11px] text-brand-700">
 Asking Price: {formatPrice(activeConversation?.listing?.price, activeConversation?.listing?.priceType)} • {activeConversation?.listing?.location?.city || 'Nigeria'}
 </span>
 </div>
 <span className="px-2.5 py-1 rounded-full bg-white text-brand-700 font-bold text-[10px] border border-brand-200 shrink-0 ml-2">
 {activeConversation?.listing?.mode === 'service' ? 'Local Service' : 'Physical Good'}
 </span>
 </div>

 <div className="space-y-2">
 <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
 Physical Verification Steps Before Paying
 </span>

 <div className="space-y-2 bg-slate-50 p-3.5 rounded-2xl border border-slate-200">
 {activeConversation?.listing?.category?.toLowerCase().includes('phone') ||
 activeConversation?.listing?.category?.toLowerCase().includes('computer') ||
 activeConversation?.listing?.category?.toLowerCase().includes('tech') ? (
 <>
 <div className="flex items-start gap-2">
 <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
 <span><strong>IMEI & System Reset:</strong> Dial *#06# to verify matching IMEI; confirm iCloud / Google account is fully signed out.</span>
 </div>
 <div className="flex items-start gap-2">
 <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
 <span><strong>Hardware Tests:</strong> Test all touch corners, cameras, speakers, Wi-Fi connectivity, and charging port.</span>
 </div>
 <div className="flex items-start gap-2">
 <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
 <span><strong>Battery Health:</strong> Inspect battery health in system settings and ensure device does not overheat.</span>
 </div>
 </>
 ) : activeConversation?.listing?.category?.toLowerCase().includes('appliance') ||
 activeConversation?.listing?.category?.toLowerCase().includes('electronic') ? (
 <>
 <div className="flex items-start gap-2">
 <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
 <span><strong>Live Power Test:</strong> Power on the device in the presence of the seller. For TVs, check panel for lines or dead pixels.</span>
 </div>
 <div className="flex items-start gap-2">
 <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
 <span><strong>Coil & Engine (Generators):</strong> Inspect copper coil winding color, check oil level, and test cold start under load.</span>
 </div>
 <div className="flex items-start gap-2">
 <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
 <span><strong>Loading Access:</strong> Ensure meeting spot has car pull-up access for safe vehicle loading.</span>
 </div>
 </>
 ) : (
 <>
 <div className="flex items-start gap-2">
 <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
 <span><strong>Inspection in Daylight:</strong> Test and verify all functions, zippers, materials, and accessories in daylight.</span>
 </div>
 <div className="flex items-start gap-2">
 <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
 <span><strong>Milestones (Services):</strong> Agree on milestone deliverables before physical work starts; never pay full amount upfront.</span>
 </div>
 </>
 )}

 <div className="flex items-start gap-2 pt-1 border-t border-slate-200">
 <ShieldCheck className="w-4 h-4 text-brand-600 shrink-0 mt-0.5" />
 <span><strong>Bank Payment Safety:</strong> Verify bank transfer balance directly inside your official banking app. Never rely on SMS notifications alone.</span>
 </div>
 </div>
 </div>
 </div>

 <div className="flex items-center justify-between pt-2">
 <button
 type="button"
 onClick={() => {
 setAiSafetyModalOpen(false);
 setMeetupModalOpen(true);
 }}
 className="text-xs font-bold text-brand-700 hover:text-brand-800 flex items-center gap-1 cursor-pointer"
 >
 <MapPin className="w-3.5 h-3.5" />
 <span>Suggest Safe Spot</span>
 </button>

 <button
 type="button"
 onClick={() => setAiSafetyModalOpen(false)}
 className="px-5 py-2.5 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-bold transition cursor-pointer"
 >
 Got It
 </button>
 </div>
 </ResponsiveSheet>

 {/* WhatsApp-Style Long-Press Chat Action Sheet (Draggable Vaul Bottom Sheet on Mobile) */}
 <ResponsiveSheet
 open={Boolean(chatActionSheetConv)}
 onClose={() => setChatActionSheetConv(null)}
 title="Chat Options"
 maxWidth="max-w-sm"
 showDefaultHeader={false}
 bodyClassName="p-0"
 >
 {chatActionSheetConv && (() => {
 const sheetPartner = getOtherParticipant(chatActionSheetConv);
 return (
 <div>
 <div className="px-4 py-3.5 border-b border-slate-100 flex items-center gap-3">
 <div className="w-10 h-10 rounded-xl bg-brand-100 text-brand-700 font-bold text-xs flex items-center justify-center shrink-0 border border-brand-200 overflow-hidden">
 {sheetPartner?.avatar ? (
 <img
 src={resolveMediaUrl(sheetPartner.avatar)}
 alt={sheetPartner?.name}
 className="w-full h-full object-cover"
 />
 ) : (
 sheetPartner?.name?.charAt(0).toUpperCase() || 'U'
 )}
 </div>
 <div className="min-w-0 flex-1">
 <p className="text-sm font-bold text-slate-900 truncate">
 {sheetPartner?.name || 'Member'}
 </p>
 <p className="text-[11px] text-slate-500 truncate">
 {chatActionSheetConv.listing?.title || 'Listing'}
 </p>
 </div>
 <button
 type="button"
 onClick={() => setChatActionSheetConv(null)}
 aria-label="Close options"
 className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition cursor-pointer"
 >
 <X className="w-4 h-4" />
 </button>
 </div>

 <div className="p-2 pb-4 sm:pb-2 space-y-1">
 <button
 type="button"
 onClick={() => handleTogglePinChat(chatActionSheetConv)}
 className="w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-xs font-bold text-slate-800 hover:bg-slate-50 transition cursor-pointer"
 >
 {chatActionSheetConv.isPinned ? (
 <>
 <PinOff className="w-4 h-4 text-slate-500 shrink-0" />
 <span>Unpin Chat</span>
 </>
 ) : (
 <>
 <Pin className="w-4 h-4 text-brand-600 shrink-0" />
 <span>Pin Chat to Top</span>
 </>
 )}
 </button>

 <button
 type="button"
 onClick={() => handleToggleMarkUnread(chatActionSheetConv)}
 className="w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-xs font-bold text-slate-800 hover:bg-slate-50 transition cursor-pointer"
 >
 {(chatActionSheetConv.unreadCount || 0) > 0 || chatActionSheetConv.isMarkedUnread ? (
 <>
 <MailOpen className="w-4 h-4 text-slate-500 shrink-0" />
 <span>Mark as Read</span>
 </>
 ) : (
 <>
 <Mail className="w-4 h-4 text-brand-600 shrink-0" />
 <span>Mark as Unread</span>
 </>
 )}
 </button>

 <button
 type="button"
 onClick={() => promptDeleteConversation(chatActionSheetConv)}
 className="w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-xs font-bold text-rose-600 hover:bg-rose-50 transition cursor-pointer"
 >
 <Trash2 className="w-4 h-4 text-rose-500 shrink-0" />
 <span>Delete Chat</span>
 </button>

 <button
 type="button"
 onClick={() => setChatActionSheetConv(null)}
 className="w-full flex items-center justify-center px-3.5 py-2.5 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100 transition cursor-pointer"
 >
 Cancel
 </button>
 </div>
 </div>
 );
 })()}
 </ResponsiveSheet>

 {/* Phase 2: Message-Level Actions & Quick Emoji Reactions Sheet */}
 <MessageActionSheet
 message={activeMessageAction}
 currentUserId={currentUserId}
 onClose={() => setActiveMessageAction(null)}
 onReact={handleToggleReaction}
 onReply={handleStartReply}
 onCopy={handleCopyMessageText}
 onEdit={handleStartEdit}
 onDeleteForMe={handleDeleteMessageForMe}
 onDeleteForEveryone={handleDeleteMessageForEveryone}
 />

 {/* Trusted Logistics Match Sheet (physical goods) */}
 <LogisticsMatchSheet
 open={logisticsSheetOpen}
 onClose={() => setLogisticsSheetOpen(false)}
 pickupState={activeConversation?.listing?.state || activeConversation?.listing?.location?.state || ''}
 pickupLga={activeConversation?.listing?.lga || activeConversation?.listing?.location?.lga || ''}
 pickupCity={activeConversation?.listing?.location?.city || ''}
 itemTitle={activeConversation?.listing?.title || ''}
 onShareToChat={!isSelfConversation && !isOtherUserBlocked && !isDeclined && !isSenderLimitReached ? handleShareLogisticsToChat : null}
 sharing={sharingLogistics}
 />

 {/* Confirmation Modal */}
 <ConfirmModal
 isOpen={confirmModalConfig.isOpen}
 onClose={() => setConfirmModalConfig((prev) => ({ ...prev, isOpen: false }))}
 onConfirm={confirmModalConfig.onConfirm}
 title={confirmModalConfig.title}
 message={confirmModalConfig.message}
 confirmText={confirmModalConfig.confirmText}
 variant={confirmModalConfig.variant}
 icon={confirmModalConfig.icon}
 />
 </div>
 );
}
