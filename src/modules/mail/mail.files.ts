export const INLINE_IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/jpg", "image/gif", "image/webp"]);
export const INLINE_IMAGE_MAX_BYTES = 5 * 1024 * 1024;
export const INLINE_IMAGES_TOTAL_BYTES = 10 * 1024 * 1024;
export const INLINE_IMAGES_MAX = 20;

export const referencedContentIds = (html: string) =>
  new Set(
    [...html.matchAll(/cid:([^"'\s)>]+)/gi)].map((match) =>
      (match[1] ?? "").trim().replace(/^<|>$/g, "").toLowerCase(),
    ),
  );

const UNSAFE_INLINE_TYPES =
  /^(?:text\/html|text\/xml|application\/xml|application\/xhtml\+xml|image\/svg\+xml|application\/javascript|text\/javascript)$/i;
const MIME_TYPE = /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/i;

export const safeDownloadType = (declared: string | null | undefined) => {
  const type = (declared ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
  return MIME_TYPE.test(type) && !UNSAFE_INLINE_TYPES.test(type) ? type : "application/octet-stream";
};

export const bufferStream = (buffer: Uint8Array): ReadableStream<Uint8Array> =>
  new ReadableStream({
    start(controller) {
      controller.enqueue(buffer);
      controller.close();
    },
  });
