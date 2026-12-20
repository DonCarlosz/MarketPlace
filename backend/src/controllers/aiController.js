import { chatWithAssistant, draftListingCoPilot } from '../services/aiService.js';

/**
 * @route   POST /api/ai/chat
 * @desc    Chat with the Universal Platform AI Assistant (Platform Q&A & Conversational Search)
 * @access  Public / Optional Auth (Rate-Limited)
 */
export const chatWithAssistantController = async (req, res, next) => {
  try {
    const { messages, context } = req.body;

    if (!messages || !Array.isArray(messages) || messages.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'A valid messages array is required.',
      });
    }

    // Cap message history & per-message length to prevent token/quota DoS
    const sanitizedMessages = messages
      .slice(-10)
      .filter((m) => m && typeof m.content === 'string' && m.content.trim().length > 0)
      .map((m) => ({
        role: m.role === 'assistant' ? 'assistant' : 'user',
        content: m.content.trim().slice(0, 1000),
      }));

    if (sanitizedMessages.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'Please enter a valid message.',
      });
    }

    const rawRoute =
      typeof context?.currentRoute === 'string' ? context.currentRoute.trim().slice(0, 140) : '/';
    const listingRouteMatch = rawRoute.match(/^\/listing\/([a-f0-9]{24})/i);

    const userContext = {
      name:
        req.user?.name ||
        (typeof context?.userName === 'string' ? context.userName.trim().slice(0, 60) : 'Guest User'),
      city:
        req.user?.location?.city ||
        (typeof context?.userCity === 'string' ? context.userCity.trim().slice(0, 60) : 'Nigeria'),
      currentRoute: rawRoute,
      currentListingId: listingRouteMatch ? listingRouteMatch[1] : null,
    };

    const result = await chatWithAssistant({ messages: sanitizedMessages, userContext });

    res.json({
      success: true,
      reply: result.reply,
      listings: result.listings || [],
      followUpPrompts: result.followUpPrompts || [],
    });
  } catch (error) {
    next(error);
  }
};

const ALLOWED_AI_IMAGE_MIMES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/heic',
  'image/heif',
]);

/**
 * @route   POST /api/ai/draft-listing
 * @desc    Listing Wizard Co-Pilot: Auto-draft titles, descriptions, categories, and price corridors
 * @access  Private (Rate-Limited)
 */
export const draftListingController = async (req, res, next) => {
  try {
    const { prompt, category, mode, imageBase64, mimeType } = req.body || {};

    const cleanPrompt = typeof prompt === 'string' ? prompt.trim().slice(0, 1500) : '';
    const cleanImage = typeof imageBase64 === 'string' ? imageBase64.trim() : '';

    if (!cleanPrompt && !cleanImage) {
      return res.status(400).json({
        success: false,
        message: 'Please provide either text notes/description or an image to analyze.',
      });
    }

    if (cleanImage.length > 4 * 1024 * 1024) {
      return res.status(400).json({
        success: false,
        message: 'Image payload is too large for AI analysis. Please use a smaller image.',
      });
    }

    const normalizedMime = typeof mimeType === 'string' ? mimeType.split(';')[0].trim().toLowerCase() : '';
    const safeMime = ALLOWED_AI_IMAGE_MIMES.has(normalizedMime) ? normalizedMime : null;
    if (cleanImage && !safeMime) {
      return res.status(400).json({
        success: false,
        message: 'Unsupported image format for AI analysis. Please use JPG, PNG, WebP, or HEIC.',
      });
    }

    const draft = await draftListingCoPilot({
      prompt: cleanPrompt,
      category: typeof category === 'string' ? category.trim().slice(0, 80) : '',
      mode: ['second-hand', 'new', 'service'].includes(mode) ? mode : 'second-hand',
      imageBase64: cleanImage || null,
      mimeType: cleanImage ? safeMime : null,
    });

    res.json({
      success: true,
      draft,
    });
  } catch (error) {
    next(error);
  }
};
