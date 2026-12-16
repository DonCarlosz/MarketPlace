import mongoose from 'mongoose';

// Ownership registry for every uploaded media asset (Cloudinary or MongoDB Media).
// Cleanup helpers only destroy an asset when its recorded owner matches the caller.
const mediaAssetSchema = new mongoose.Schema(
  {
    url: { type: String, required: true, unique: true },
    provider: { type: String, enum: ['cloudinary', 'mongodb'], required: true },
    publicId: { type: String, required: true, index: true },
    resourceType: { type: String, default: 'image' },
    purpose: { type: String, default: 'listing' },
    uploadedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
      index: true,
    },
  },
  { timestamps: true }
);

const MediaAsset = mongoose.model('MediaAsset', mediaAssetSchema);
export default MediaAsset;
