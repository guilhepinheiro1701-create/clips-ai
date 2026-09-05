import { env } from '@/lib/env';
import { LocalStorage } from './local';
import { S3Storage } from './s3';
import type { StorageService } from './types';

let instance: StorageService | null = null;

/** The app's single storage instance, chosen by STORAGE_DRIVER. */
export function getStorage(): StorageService {
  if (!instance) {
    instance = env.STORAGE_DRIVER === 's3' ? new S3Storage() : new LocalStorage();
  }
  return instance;
}

/** Test hook. */
export function setStorage(service: StorageService | null) {
  instance = service;
}

export * from './types';
export { LocalStorage } from './local';
export { S3Storage } from './s3';
