// Uploads an in-memory file (from multer's memoryStorage) to a Supabase Storage
// bucket and returns its public URL.
const { getClient } = require('./supabaseClient');
const { sniffImage } = require('./security');

const TYPES = { png: 'image/png', jpg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' };

const BUCKET = process.env.SUPABASE_BUCKET || 'media';

async function uploadImage(file, folder = 'uploads') {
  if (!file) return '';
  // Trust the file's real content, not the name or type the browser claims.
  const kind = sniffImage(file.buffer);
  if (!kind) throw new Error('That file is not a valid PNG, JPG, WEBP or GIF image.');
  const sb = getClient();
  const key = `${folder}/${Date.now()}-${Math.round(Math.random() * 1e9)}.${kind}`;

  const { error } = await sb.storage.from(BUCKET).upload(key, file.buffer, {
    contentType: TYPES[kind],
    upsert: false
  });
  if (error) throw error;

  const { data } = sb.storage.from(BUCKET).getPublicUrl(key);
  return data.publicUrl;
}

module.exports = { uploadImage };
