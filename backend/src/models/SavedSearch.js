import mongoose from 'mongoose';

// A buyer's saved Market search. Matching new listings trigger a web push (never email).
const savedSearchSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    name: {
      type: String,
      trim: true,
      maxlength: 80,
      default: '',
    },
    query: {
      type: String,
      trim: true,
      maxlength: 100,
      default: '',
    },
    filters: {
      mode: { type: String, enum: ['second-hand', 'new', 'service', null], default: null },
      category: { type: String, default: '' },
      state: { type: String, default: '' },
      lga: { type: [String], default: [] },
      minPrice: { type: Number, default: null },
      maxPrice: { type: Number, default: null },
      condition: { type: String, default: '' },
      specs: { type: Map, of: String, default: {} },
      // Optional distance filter: radius in km around an anchor ([lng, lat], rounded to ~100 m)
      radiusKm: { type: Number, default: null },
      near: {
        type: new mongoose.Schema({ coordinates: { type: [Number], default: undefined }, label: { type: String, default: '' } }, { _id: false }),
        default: null,
      },
    },
    // Stable fingerprint of query + filters, used to stop the same search being saved twice
    signature: {
      type: String,
      required: true,
    },
    active: {
      type: Boolean,
      default: true,
    },
    lastCheckedAt: {
      type: Date,
      default: Date.now,
    },
    lastNotifiedAt: {
      type: Date,
      default: null,
    },
    // Matches since the user last opened this search (drives the in-app badge)
    newMatchCount: {
      type: Number,
      default: 0,
    },
    // Matches that arrived during the push cooldown; flushed as one summary push later
    pendingPushCount: {
      type: Number,
      default: 0,
    },
    lastMatchListing: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Listing',
      default: null,
    },
  },
  { timestamps: true }
);

savedSearchSchema.index({ user: 1, signature: 1 }, { unique: true });
savedSearchSchema.index({ active: 1, 'filters.mode': 1 });
savedSearchSchema.index({ pendingPushCount: 1, lastNotifiedAt: 1 });

const SavedSearch = mongoose.model('SavedSearch', savedSearchSchema);
export default SavedSearch;
