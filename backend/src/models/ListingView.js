import mongoose from 'mongoose';

// One row per (listing, viewer) per 30 days. Replaces the unbounded Listing.viewedBy array.
const listingViewSchema = new mongoose.Schema({
  listing: { type: mongoose.Schema.Types.ObjectId, ref: 'Listing', required: true },
  viewerKey: { type: String, required: true },
  createdAt: { type: Date, default: Date.now },
});

listingViewSchema.index({ listing: 1, viewerKey: 1 }, { unique: true });
listingViewSchema.index({ createdAt: 1 }, { expireAfterSeconds: 30 * 24 * 60 * 60 });

const ListingView = mongoose.model('ListingView', listingViewSchema);
export default ListingView;
