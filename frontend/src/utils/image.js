export const MAX_PROOF_BYTES = 1_500_000;
export const DEFAULT_MAX_DIMENSION = 1280;

export function computeScaledDimensions(width, height, maxDimension = DEFAULT_MAX_DIMENSION) {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    throw new Error('Invalid image dimensions.');
  }
  const largest = Math.max(width, height);
  if (largest <= maxDimension) {
    return { width: Math.round(width), height: Math.round(height) };
  }
  const scale = maxDimension / largest;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale))
  };
}

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Could not read that image file.'));
    };
    img.src = objectUrl;
  });
}

function canvasToJpegBlob(canvas, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error('Could not compress image to JPEG.'));
          return;
        }
        resolve(blob);
      },
      'image/jpeg',
      quality
    );
  });
}

/**
 * Resizes and compresses a browser image File into a JPEG Blob under maxBytes (1.5 MB).
 */
export async function compressImageToJpeg(
  file,
  { maxBytes = MAX_PROOF_BYTES, maxDimension = DEFAULT_MAX_DIMENSION } = {}
) {
  if (!file || (file.type && !file.type.startsWith('image/'))) {
    throw new Error('Please choose an image file.');
  }

  const img = await loadImage(file);
  const srcWidth = img.naturalWidth || img.width;
  const srcHeight = img.naturalHeight || img.height;

  const qualities = [0.82, 0.68, 0.54, 0.4];
  const dimensionSteps = [maxDimension, 960, 720];

  for (const dim of dimensionSteps) {
    const { width, height } = computeScaledDimensions(srcWidth, srcHeight, dim);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Browser canvas is unavailable.');
    }
    // Paint white background so transparent PNGs convert cleanly to JPEG.
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);

    for (const quality of qualities) {
      const blob = await canvasToJpegBlob(canvas, quality);
      if (blob.size >= 1 && blob.size <= maxBytes) {
        return blob;
      }
    }
  }

  throw new Error('Photo is still over 1.5 MB after resizing. Please pick a smaller image.');
}
