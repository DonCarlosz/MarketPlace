import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Loaded as the very first import in server.js so ESM-hoisted modules see .env values.
dotenv.config({ path: path.join(__dirname, '../../.env') });
