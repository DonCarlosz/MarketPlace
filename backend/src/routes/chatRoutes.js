import express from 'express';
import {
  getUnreadSummary,
  getConversations,
  createOrGetConversation,
  getConversationsWithUser,
  getMessages,
  sendMessage,
  acceptConversation,
  declineConversation,
  deleteConversation,
  blockUser,
  unblockUser,
  getBlockedUsers,
  respondToOffer,
  suggestSafeMeetupSpots,
  markConversationRead,
  togglePinConversation,
  toggleMarkUnread,
  editMessage,
  deleteMessage,
  toggleReaction,
  markVoicePlayed,
  respondToMeetup,
  checkInMeetup,
} from '../controllers/chatController.js';
import { protect } from '../middleware/auth.js';
import { aiLimiter } from '../middleware/rateLimiter.js';

const router = express.Router();

router.use(protect); // all chat routes require authentication

router.get('/unread-count', getUnreadSummary);
router.get('/conversations', getConversations);
router.post('/conversations', createOrGetConversation);
router.get('/with/:userId', getConversationsWithUser);
router.get('/conversations/:id/messages', getMessages);
router.post('/conversations/:id/messages', sendMessage);

// WhatsApp-style thread actions (live read receipt, pin, mark unread)
router.patch('/conversations/:id/read', markConversationRead);
router.patch('/conversations/:id/pin', togglePinConversation);
router.patch('/conversations/:id/unread', toggleMarkUnread);

// WhatsApp-style message actions (edit, delete/unsend, reactions, voice listened)
router.patch('/messages/:id', editMessage);
router.delete('/messages/:id', deleteMessage);
router.post('/messages/:id/react', toggleReaction);
router.patch('/messages/:id/played', markVoicePlayed);

// In-Chat Offer Response
router.patch('/messages/:id/offer', respondToOffer);

// Safe meetup: accept / decline and "I've arrived" check-in
router.patch('/messages/:id/meetup', respondToMeetup);
router.post('/messages/:id/arrived', checkInMeetup);

// Message request acceptance, decline & chat deletion
router.patch('/conversations/:id/accept', acceptConversation);
router.patch('/conversations/:id/decline', declineConversation);
router.delete('/conversations/:id', deleteConversation);

// Discreet Block & Unblock
router.post('/block/:userId', blockUser);
router.post('/unblock/:userId', unblockUser);
router.get('/blocked-users', getBlockedUsers);

// Smart Geo-AI Safe Meetup Discovery
router.post('/suggest-safe-spots', aiLimiter, suggestSafeMeetupSpots);

export default router;
