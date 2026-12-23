import { randomBytes } from 'node:crypto';
import { v2 as cloudinary, type UploadApiResponse } from 'cloudinary';
import { isObjectIdOrHexString } from 'mongoose';
import type { StorageEnv } from '../config/intake-env';
import { StoredFile } from '../models/feedback.model';

/**
 * Where screenshot bytes live. Files are never written to or served from the API's disk:
 * the API streams them only through short-lived signed links (see signed-urls.ts).
 */
export interface FileStore {
  readonly driver: 'database' | 'cloudinary';
  /** Saves the bytes and returns the key to find them again. */
  put(input: { data: Buffer; mimeType: string; folder: string }): Promise<string>;
  /** The bytes, or null when the file is gone. */
  get(key: string): Promise<Buffer | null>;
  remove(key: string): Promise<void>;
}

/** MongoDB storage: fine for local work and small deployments (images are re-encoded and small). */
export function createDatabaseStore(): FileStore {
  return {
    driver: 'database',
    async put({ data, mimeType }) {
      const file = await StoredFile.create({ data, mimeType, bytes: data.length });
      return file.id;
    },
    async get(key) {
      if (!isObjectIdOrHexString(key)) return null;
      const file = await StoredFile.findById(key);
      return file ? Buffer.from(file.data) : null;
    },
    async remove(key) {
      if (isObjectIdOrHexString(key)) await StoredFile.deleteOne({ _id: key });
    },
  };
}

interface CloudinaryCredentials {
  cloud_name: string;
  api_key: string;
  api_secret: string;
}

export function parseCloudinaryUrl(url: string): CloudinaryCredentials {
  const parsed = new URL(url);
  if (parsed.protocol !== 'cloudinary:' || !parsed.username || !parsed.password) {
    throw new Error('CLOUDINARY_URL must look like cloudinary://<api_key>:<api_secret>@<cloud>');
  }
  return {
    cloud_name: parsed.hostname,
    api_key: decodeURIComponent(parsed.username),
    api_secret: decodeURIComponent(parsed.password),
  };
}

const MAX_DOWNLOAD_BYTES = 15 * 1024 * 1024;

/**
 * Cloudinary's free tier. Files are uploaded as "authenticated" assets with random names, so
 * they can only be fetched with a URL signed by our API secret, and that URL never leaves the
 * server: browsers get the API's own short-lived link instead.
 */
export function createCloudinaryStore(url: string, fetchImpl: typeof fetch = fetch): FileStore {
  const credentials = parseCloudinaryUrl(url);
  const signedUrl = (publicId: string) =>
    cloudinary.url(publicId, {
      ...credentials,
      type: 'authenticated',
      resource_type: 'image',
      sign_url: true,
      secure: true,
      // No SDK analytics parameter on our URLs.
      urlAnalytics: false,
    });

  return {
    driver: 'cloudinary',
    async put({ data, folder }) {
      const result = await new Promise<UploadApiResponse>((resolve, reject) => {
        const stream = cloudinary.uploader.upload_stream(
          {
            ...credentials,
            resource_type: 'image',
            type: 'authenticated',
            folder: `teevrakarya/${folder}`,
            public_id: randomBytes(16).toString('hex'),
            overwrite: false,
            format: 'webp',
          },
          (error, response) => {
            if (error || !response) reject(new Error(error?.message ?? 'Cloudinary upload failed'));
            else resolve(response);
          },
        );
        stream.end(data);
      });
      // The key includes the format so the signed delivery URL points at the stored file.
      return `${result.public_id}.${result.format}`;
    },
    async get(key) {
      const response = await fetchImpl(signedUrl(key), { signal: AbortSignal.timeout(20_000) });
      if (response.status === 404) return null;
      if (!response.ok) throw new Error(`Cloudinary download failed (${response.status})`);
      const length = Number(response.headers.get('content-length') ?? 0);
      if (length > MAX_DOWNLOAD_BYTES) throw new Error('Stored file is unexpectedly large');
      return Buffer.from(await response.arrayBuffer());
    },
    async remove(key) {
      const publicId = key.replace(/\.[a-z0-9]+$/i, '');
      await cloudinary.uploader.destroy(publicId, {
        ...credentials,
        type: 'authenticated',
        resource_type: 'image',
        invalidate: true,
      });
    },
  };
}

export function createFileStore(env: StorageEnv): FileStore {
  if (env.FILE_STORAGE === 'cloudinary') {
    if (!env.CLOUDINARY_URL) throw new Error('FILE_STORAGE=cloudinary needs CLOUDINARY_URL');
    return createCloudinaryStore(env.CLOUDINARY_URL);
  }
  return createDatabaseStore();
}
