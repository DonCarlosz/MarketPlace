import mongoose from 'mongoose';

const listingSchema = new mongoose.Schema(
  {
    seller: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    mode: {
      type: String,
      enum: ['second-hand', 'new', 'service'],
      required: [true, 'Listing mode is required (second-hand, new, or service)'],
      index: true,
    },
    title: {
      type: String,
      required: [true, 'Please enter a title'],
      trim: true,
      maxlength: [100, 'Title cannot exceed 100 characters'],
    },
    description: {
      type: String,
      required: [true, 'Please enter a description'],
      maxlength: [2000, 'Description cannot exceed 2000 characters'],
    },
    price: {
      type: Number,
      required: [true, 'Please provide a price or base rate (0 for free/quote)'],
      min: [0, 'Price cannot be negative'],
    },
    priceType: {
      type: String,
      enum: ['fixed', 'negotiable', 'starting-at', 'hourly', 'free'],
      default: 'fixed',
    },
    category: {
      type: String,
      required: [true, 'Please select a category'],
      trim: true,
      index: true,
    },
    // Item specific
    condition: {
      type: String,
      enum: ['brand-new', 'like-new', 'good', 'fair', 'for-parts', 'not-applicable'],
      default: function () {
        return this.mode === 'new' ? 'brand-new' : this.mode === 'second-hand' ? 'good' : 'not-applicable';
      },
    },
    // Service specific
    serviceType: {
      type: String,
      trim: true,
      default: '',
    },
    availabilityNotes: {
      type: String,
      maxlength: [300, 'Availability notes cannot exceed 300 characters'],
      default: '',
    },
    // Media
    images: [
      {
        url: { type: String, required: true },
        caption: { type: String, default: '' },
      },
    ],
    // Perceptual fingerprints (64-bit dHash, 16 hex chars) of listing photos, used to
    // detect same-seller reposts and reused/stock photos. Never sent to clients.
    imageHashes: {
      type: [String],
      default: undefined,
      select: false,
    },
    // 7 pigeonhole bands per hash for indexed near-duplicate candidate lookup
    imageHashBands: {
      type: [String],
      default: undefined,
      select: false,
    },
    // Structured Specifications & Flaws
    itemSpecifics: {
      type: Map,
      of: String,
      default: {},
    },
    flawDescription: {
      type: String,
      maxlength: [500, 'Flaw description cannot exceed 500 characters'],
      default: '',
    },
    // Negotiation & Delivery
    acceptsOffers: {
      type: Boolean,
      default: true,
    },
    minimumOfferPrice: {
      type: Number,
      default: 0,
      min: [0, 'Minimum offer cannot be negative'],
    },
    allowsDelivery: {
      type: Boolean,
      default: false,
    },
    // Location & Meetup guidance
    location: {
      type: {
        type: String,
        enum: ['Point'],
        default: 'Point',
      },
      coordinates: {
        type: [Number], // [longitude, latitude]
        required: true,
      },
      city: {
        type: String,
        required: [true, 'City/Region is required'],
        trim: true,
      },
      neighborhood: {
        type: String,
        trim: true,
        default: '',
      },
    },
    // Nigerian State and LGA (canonical names from shared/nigeria.js). Optional and inferred from the
    // city when a seller does not pick them, so older listings keep working.
    state: {
      type: String,
      trim: true,
      default: undefined,
    },
    lga: {
      type: String,
      trim: true,
      default: undefined,
    },
    preferredMeetup: {
      type: String,
      maxlength: [300, 'Preferred meetup notes cannot exceed 300 characters'],
      default: 'Public meetup point (café, mall, library, or local safe-exchange zone).',
    },
    status: {
      type: String,
      enum: ['active', 'sold', 'completed', 'inactive'],
      default: 'active',
      index: true,
    },
    // Lifecycle for physical goods only (second-hand and new). Services never expire:
    // expiresAt stays null and none of these fields are set for mode 'service'.
    expiresAt: {
      type: Date,
      default: null,
    },
    // Set when the expiry job deactivates a listing (status becomes 'inactive')
    expiredAt: {
      type: Date,
      default: null,
    },
    // Last time the seller touched the listing (create, edit, renew, confirm, chat reply)
    lastActivityAt: {
      type: Date,
      default: null,
    },
    // Set when oBuy asks the seller "Still available?"; cleared once they answer
    stillAvailablePromptedAt: {
      type: Date,
      default: null,
    },
    // Buyer the seller marked this item as sold to (one of the chat participants), if any
    soldTo: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    soldAt: {
      type: Date,
      default: null,
    },
    // Bulk post: every item published together shares one batch id so the seller can edit the
    // whole batch again in the Bulk editor. Single listings keep null / 'single'.
    bulkBatchId: {
      type: String,
      default: null,
    },
    postedVia: {
      type: String,
      enum: ['single', 'bulk'],
      default: 'single',
    },
    // G18: free weekly bump. The default "newest" feed sorts by bumpedAt, then createdAt.
    bumpedAt: {
      type: Date,
      default: undefined,
    },
    // G17: unique views per Nigerian calendar day, last 14 days only (owner stats)
    dailyViews: {
      type: [{ _id: false, d: String, c: { type: Number, default: 0 } }],
      default: undefined,
      select: false,
    },
    // Throttle for price drop pushes to people who saved the listing
    priceDropNotifiedAt: {
      type: Date,
      default: null,
      select: false,
    },
    views: {
      type: Number,
      default: 0,
    },
    viewedBy: {
      type: [String],
      default: [],
      select: false,
    },
    favoritesCount: {
      type: Number,
      default: 0,
    },
  },
  {
    timestamps: true,
  }
);

// 2dsphere index for location radius/proximity searches
listingSchema.index({ 'location.coordinates': '2dsphere' });
listingSchema.index({ title: 'text', description: 'text', category: 'text' });

// Compound indexes for high-speed paginated Market feed, Seller Profile, and Price sorting
listingSchema.index({ status: 1, mode: 1, category: 1, createdAt: -1 });
listingSchema.index({ status: 1, seller: 1, createdAt: -1 });
listingSchema.index({ status: 1, mode: 1, price: 1 });
listingSchema.index({ status: 1, createdAt: -1 });
listingSchema.index({ status: 1, bumpedAt: -1, createdAt: -1 });
listingSchema.index({ status: 1, mode: 1, bumpedAt: -1, createdAt: -1 });
listingSchema.index({ status: 1, views: -1 });
listingSchema.index({ status: 1, state: 1, lga: 1, createdAt: -1 });
// Lifecycle job scans: only active listings with an expiry date
listingSchema.index({ status: 1, expiresAt: 1 });
listingSchema.index({ seller: 1, bulkBatchId: 1, createdAt: 1 }, { partialFilterExpression: { bulkBatchId: { $type: 'string' } } });
listingSchema.index({ 'images.url': 1 });
listingSchema.index({ imageHashes: 1 });
listingSchema.index({ imageHashBands: 1, status: 1 });

const Listing = mongoose.model('Listing', listingSchema);
export default Listing;
