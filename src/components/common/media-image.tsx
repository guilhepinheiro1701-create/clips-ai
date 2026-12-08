'use client';

/**
 * A poster or thumbnail from local storage.
 *
 * Files can be missing (a render was cleaned up, storage moved, the project
 * came from another machine): instead of the browser's broken-image icon the
 * card shows its placeholder. The image fades in once decoded, so a grid of
 * cards fills in smoothly rather than popping row by row.
 */
import { useState } from 'react';
import { cn } from '@/lib/utils';

export function MediaImage({
  src,
  fallback,
  className,
  alt = '',
  ...props
}: Omit<React.ImgHTMLAttributes<HTMLImageElement>, 'src'> & {
  src: string | null | undefined;
  /** Shown when there is no image or it fails to load. */
  fallback: React.ReactNode;
}) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null);

  if (!src || failedSrc === src) return <>{fallback}</>;

  return (
    <img
      {...props}
      src={src}
      alt={alt}
      // An image already in the cache can finish before React attaches onLoad.
      ref={(img) => {
        if (img?.complete && img.naturalWidth > 0 && loadedSrc !== src) setLoadedSrc(src);
      }}
      onLoad={() => setLoadedSrc(src)}
      onError={() => setFailedSrc(src)}
      className={cn('transition-opacity duration-300', loadedSrc === src ? 'opacity-100' : 'opacity-0', className)}
    />
  );
}
