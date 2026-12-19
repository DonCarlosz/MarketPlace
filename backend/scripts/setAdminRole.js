#!/usr/bin/env node
import '../src/config/env.js';
import mongoose from 'mongoose';
import User from '../src/models/User.js';

/**
 * Safely create or promote an oBuy admin/moderator account.
 *
 * Usage:
 *   node scripts/setAdminRole.js <email> [role=admin] [passwordIfCreatingOrResetting] [name]
 *
 * Examples:
 *   node scripts/setAdminRole.js admin@gmail.com admin "MyStrongPass" "oBuy Admin"
 *   node scripts/setAdminRole.js owner@example.com admin
 */
const [, , rawEmail, rawRole = 'admin', rawPassword = '', rawName = 'oBuy Admin'] = process.argv;

const VALID_ROLES = new Set(['user', 'moderator', 'admin']);

const run = async () => {
  if (!rawEmail || !rawEmail.includes('@')) {
    console.error('Usage: node scripts/setAdminRole.js <email> [role=admin] [password] [name]');
    process.exit(1);
  }

  const email = rawEmail.trim().toLowerCase();
  const role = rawRole.trim().toLowerCase();

  if (!VALID_ROLES.has(role)) {
    console.error(`Invalid role "${role}". Must be one of: user, moderator, admin.`);
    process.exit(1);
  }

  if (!process.env.MONGODB_URI) {
    console.error('MONGODB_URI is not set. Configure backend/.env before running this script.');
    process.exit(1);
  }

  await mongoose.connect(process.env.MONGODB_URI);

  try {
    let user = await User.findOne({ email }).select('+password');

    if (!user) {
      if (!rawPassword || rawPassword.length < 8) {
        console.error(
          `User "${email}" does not exist yet. Provide a password (min 8 chars) to create the account.`
        );
        process.exitCode = 1;
        return;
      }

      user = await User.create({
        name: rawName.trim() || 'oBuy Admin',
        email,
        password: rawPassword,
        role,
        isVerified: true,
        verifiedEmail: true,
        location: {
          type: 'Point',
          coordinates: [0, 0],
          city: 'Nigeria',
          neighborhood: '',
        },
      });
      console.log(`Created ${role} account: ${user.email} (${user._id})`);
      return;
    }

    user.role = role;
    user.isVerified = true;
    user.verifiedEmail = true;
    user.isSuspended = false;
    user.suspendedAt = null;
    user.suspendedReason = '';
    if (rawPassword) {
      if (rawPassword.length < 8) {
        console.error('Password must be at least 8 characters.');
        process.exitCode = 1;
        return;
      }
      user.password = rawPassword;
      user.refreshTokens = [];
      user.tokenVersion = (Number(user.tokenVersion) || 0) + 1;
    }
    await user.save();
    console.log(`Updated ${user.email} -> role="${user.role}" (${user._id})`);
  } finally {
    await mongoose.disconnect();
  }
};

run().catch((err) => {
  console.error('Failed to update admin role:', err.message);
  process.exit(1);
});
