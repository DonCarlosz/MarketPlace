import { attachBulkBatchCounts } from '../services/bulkBatchService.js';
import { invalidateSellerStatsCache, invalidateListingsCache } from './listingController.js';
import User from '../models/User.js';
import Listing from '../models/Listing.js';
import Review from '../models/Review.js';
import { computeSellerReviewStats } from '../services/reviewStatsService.js';
import { resolveReviewEligibility } from '../services/reviewEligibilityService.js';

// @desc    Get public user profile and 12-month reputation scorecard
// @route   GET /api/users/:id/profile
export const getUserProfile = async (req, res, next) => {
  try {
    const user = await User.findById(req.params.id)
      .select('-password -refreshTokens -failedLoginAttempts -lockUntil -blockedUsers')
      .lean();

    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    const isOwnRequest = req.user?._id?.toString() === user._id.toString();

    const [stats, activeListingsCount, itemsSoldCount] = await Promise.all([
      computeSellerReviewStats(user._id),
      Listing.countDocuments({ seller: user._id, status: 'active' }),
      Listing.countDocuments({ seller: user._id, status: { $in: ['sold', 'completed'] } }),
    ]);

    const matrix = stats.matrix;
    const totalReviews = stats.total;
    const hasReviews = totalReviews > 0;
    const positiveCount = stats.positive;
    const neutralCount = stats.neutral;
    const negativeCount = stats.negative;

    // Unified honest metrics: never show fake 100% or 5.0 when totalReviews === 0
    const positivePercentage = hasReviews ? stats.positivePercentage : null;
    const averageRating = hasReviews ? stats.averageRating : null;
    const detailedRatings = stats.detailedRatings;

    res.json({
      success: true,
      user: {
        _id: user._id,
        name: user.name,
        ...(isOwnRequest ? { email: user.email } : {}),
        avatar: user.avatar,
        coverImage: user.coverImage || '',
        bio: user.bio,
        location: user.location,
        isVerified: Boolean(user.isVerified),
        verifiedEmail: Boolean(user.verifiedEmail ?? user.isVerified),
        verifiedPhone: Boolean(user.verifiedPhone),
        createdAt: user.createdAt,
        activeListingsCount,
        itemsSoldCount,
      },
      reputation: {
        scorecardMatrix: matrix,
        hasReviews,
        averageRating,
        positivePercentage,
        totalReviews,
        positiveCount,
        neutralCount,
        negativeCount,
        detailedRatings,
        itemsSoldCount,
      },
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Get public listings by a specific user/seller
// @route   GET /api/users/:id/listings
export const getUserListings = async (req, res, next) => {
  try {
    const listings = await Listing.find({
      seller: req.params.id,
      status: 'active',
    })
      .sort({ createdAt: -1 })
      .limit(100)
      .populate('seller', 'name avatar location isVerified')
      .lean();
    await attachBulkBatchCounts(listings);

    res.json({
      success: true,
      listings,
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Get reviews for a user/seller
// @route   GET /api/users/:id/reviews
export const getUserReviews = async (req, res, next) => {
  try {
    const reviews = await Review.find({ seller: req.params.id })
      .populate('buyer', 'name avatar location')
      .populate('listing', 'title price images')
      .sort({ createdAt: -1 })
      .limit(50)
      .lean();

    res.json({
      success: true,
      reviews,
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Submit a verified review / feedback for a seller
// @route   POST /api/users/:id/reviews
export const submitReview = async (req, res, next) => {
  try {
    const sellerId = req.params.id;
    const buyerId = req.user._id;

    if (sellerId.toString() === buyerId.toString()) {
      return res.status(400).json({
        success: false,
        message: 'You cannot submit a review for yourself.',
      });
    }

    const sellerExists = await User.exists({ _id: sellerId });
    if (!sellerExists) {
      return res.status(404).json({
        success: false,
        message: 'Seller account not found.',
      });
    }

    const {
      listingId,
      ratingType = 'positive',
      stars = 5,
      itemAccuracy = 5,
      communication = 5,
      punctuality = 5,
      comment,
    } = req.body;

    if (typeof comment !== 'string' || !comment.trim()) {
      return res.status(400).json({
        success: false,
        message: 'Feedback comment is required.',
      });
    }

    // Reviews require an active (accepted) chat with this seller about one of their listings
    const eligibility = await resolveReviewEligibility({ buyerId, sellerId, listingId });
    if (!eligibility.ok) {
      return res.status(eligibility.status).json({ success: false, message: eligibility.message });
    }
    const reviewListingId = eligibility.listingId;

    // One review per buyer, seller and listing (a repeat submission updates it)
    const duplicateFilter = { seller: sellerId, buyer: buyerId, listing: reviewListingId };

    let existingReview = await Review.findOne(duplicateFilter);

    const validRatingType = ['positive', 'neutral', 'negative'].includes(ratingType)
      ? ratingType
      : 'positive';

    let parsedStars = Number(stars);
    const parsedAccuracy = Math.max(1, Math.min(5, Number(itemAccuracy) || 3));
    const parsedComm = Math.max(1, Math.min(5, Number(communication) || 3));
    const parsedPunct = Math.max(1, Math.min(5, Number(punctuality) || 3));
    const calculatedAverage = Math.round((parsedAccuracy + parsedComm + parsedPunct) / 3);

    if (!Number.isFinite(parsedStars) || parsedStars < 1) {
      parsedStars = calculatedAverage;
    }

    if (validRatingType === 'negative') {
      parsedStars = Math.max(1, Math.min(2, Math.min(parsedStars, calculatedAverage)));
    } else if (validRatingType === 'neutral') {
      parsedStars = Math.min(3, Math.max(2, parsedStars));
    } else if (validRatingType === 'positive') {
      parsedStars = Math.min(5, Math.max(4, parsedStars));
    }

    const cleanComment = comment.trim().slice(0, 1000);
    let wasUpdate = Boolean(existingReview);
    let review;
    if (existingReview) {
      existingReview.ratingType = validRatingType;
      existingReview.stars = parsedStars;
      existingReview.itemAccuracy = parsedAccuracy;
      existingReview.communication = parsedComm;
      existingReview.punctuality = parsedPunct;
      existingReview.comment = cleanComment;
      review = await existingReview.save();
    } else {
      try {
        review = await Review.create({
          seller: sellerId,
          buyer: buyerId,
          listing: reviewListingId,
          ratingType: validRatingType,
          stars: parsedStars,
          itemAccuracy: parsedAccuracy,
          communication: parsedComm,
          punctuality: parsedPunct,
          comment: cleanComment,
        });
      } catch (createErr) {
        if (createErr?.code === 11000) {
          existingReview = await Review.findOne(duplicateFilter);
          if (existingReview) {
            wasUpdate = true;
            existingReview.ratingType = validRatingType;
            existingReview.stars = parsedStars;
            existingReview.itemAccuracy = parsedAccuracy;
            existingReview.communication = parsedComm;
            existingReview.punctuality = parsedPunct;
            existingReview.comment = cleanComment;
            review = await existingReview.save();
          } else {
            throw createErr;
          }
        } else {
          throw createErr;
        }
      }
    }

    const populatedReview = await Review.findById(review._id)
      .populate('buyer', 'name avatar location')
      .populate('listing', 'title price images');

    // Synchronize cached feedback metrics on User model via a single aggregation
    const stats = await computeSellerReviewStats(sellerId);
    await User.findByIdAndUpdate(sellerId, {
      'feedbackScore.positive': stats.positive,
      'feedbackScore.neutral': stats.neutral,
      'feedbackScore.negative': stats.negative,
      'feedbackScore.totalReviews': stats.total,
      'feedbackScore.positivePercentage': stats.positivePercentage,
      'detailedRatings.itemAccuracy': stats.detailedRatings.itemAccuracy,
      'detailedRatings.communication': stats.detailedRatings.communication,
      'detailedRatings.punctuality': stats.detailedRatings.punctuality,
    });

    invalidateSellerStatsCache(sellerId);
    invalidateListingsCache(reviewListingId);

    res.status(wasUpdate ? 200 : 201).json({
      success: true,
      updated: wasUpdate,
      review: populatedReview,
      message: wasUpdate
        ? 'Your previous feedback has been updated.'
        : 'Feedback submitted successfully.',
    });
  } catch (error) {
    next(error);
  }
};
