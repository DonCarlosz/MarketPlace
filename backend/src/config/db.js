import mongoose from 'mongoose';
import { runStartupMigrations } from './migrations.js';
import { backfillListingImageHashes } from '../services/listingIntegrityService.js';

const connectDB = async ({ retryCount = 0, onConnected = null } = {}) => {
  try {
    const uri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/local_marketplace';
    const conn = await mongoose.connect(uri, {
      maxPoolSize: 20,
      minPoolSize: 2,
      connectTimeoutMS: 15000,
      serverSelectionTimeoutMS: 12000,
      socketTimeoutMS: 45000,
    });
    console.log(`MongoDB Connected: ${conn.connection.host}`);
    if (typeof onConnected === 'function') {
      try {
        onConnected();
      } catch (err) {
        console.warn('[Startup] onConnected hook failed:', err?.message || err);
      }
    }
    runStartupMigrations().catch((err) => console.warn('[Migration] Startup migrations failed:', err?.message || err));
    // Fingerprint photos of older listings in the background (paced, non-blocking)
    if (process.env.DISABLE_IMAGE_HASH_BACKFILL !== 'true') {
      setTimeout(() => {
        backfillListingImageHashes().catch(() => {});
      }, 20000).unref?.();
    }
  } catch (error) {
    console.error(`Database connection error: ${error.message}`);
    if (retryCount < 5) {
      console.log(`Retrying MongoDB connection in 2 seconds... (Attempt ${retryCount + 1})`);
      setTimeout(() => connectDB({ retryCount: retryCount + 1, onConnected }), 2000);
    } else if (process.env.NODE_ENV === 'production') {
      process.exit(1);
    }
  }
};

export default connectDB;
