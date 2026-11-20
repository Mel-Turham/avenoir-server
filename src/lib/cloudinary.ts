import { v2 as cloudinary, type UploadApiResponse } from "cloudinary";
import { env } from "@/config/env";

cloudinary.config({
  cloud_name: env.CLOUDINARY_CLOUD_NAME,
  api_key: env.CLOUDINARY_API_KEY,
  api_secret: env.CLOUDINARY_API_SECRET,
  secure: true,
});

const IMAGE_SIZE = 512;

const IMAGE_FOLDERS = {
  avatar: `${env.CLOUDINARY_FOLDER}/avatars`,
  workspace: `${env.CLOUDINARY_FOLDER}/workspaces`,
  conversation: `${env.CLOUDINARY_FOLDER}/conversations`,
} as const;

type ImageKind = keyof typeof IMAGE_FOLDERS;

export const imagePublicId = (kind: ImageKind, id: string) =>
  `${IMAGE_FOLDERS[kind]}/${id}`;

export const uploadImage = (kind: ImageKind, id: string, buffer: Buffer) =>
  new Promise<UploadApiResponse>((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        public_id: imagePublicId(kind, id),
        asset_folder: IMAGE_FOLDERS[kind],
        resource_type: "image",
        overwrite: true,
        invalidate: true,
        transformation: [
          {
            width: IMAGE_SIZE,
            height: IMAGE_SIZE,
            crop: "fill",
            gravity: "auto",
          },
          { quality: "auto" },
        ],
        format: "webp",
      },
      (error, result) => {
        if (error || !result) return reject(error ?? new Error("Upload vide"));
        resolve(result);
      },
    );
    stream.end(buffer);
  });

export const deleteImage = (kind: ImageKind, id: string) =>
  cloudinary.uploader.destroy(imagePublicId(kind, id), {
    resource_type: "image",
    invalidate: true,
  });

export const uploadAvatar = (userId: string, buffer: Buffer) =>
  uploadImage("avatar", userId, buffer);

export const deleteAvatar = (userId: string) => deleteImage("avatar", userId);

export type ChatResourceType = "image" | "video" | "raw";

const CHAT_FOLDER = `${env.CLOUDINARY_FOLDER}/chat`;

export const uploadChatFile = (
  conversationId: string,
  key: string,
  resourceType: ChatResourceType,
  buffer: Buffer,
) =>
  new Promise<UploadApiResponse>((resolve, reject) => {
    const folder = `${CHAT_FOLDER}/${conversationId}`;
    const stream = cloudinary.uploader.upload_stream(
      {
        public_id: `${folder}/${key}`,
        asset_folder: folder,
        resource_type: resourceType,
        type: "authenticated",
        overwrite: false,
        use_filename: false,
        unique_filename: false,
      },
      (error, result) => {
        if (error || !result) return reject(error ?? new Error("Upload vide"));
        resolve(result);
      },
    );
    stream.end(buffer);
  });

export const signedChatUrl = (
  publicId: string,
  resourceType: ChatResourceType,
  format?: string | null,
) =>
  cloudinary.url(publicId, {
    resource_type: resourceType,
    type: "authenticated",
    sign_url: true,
    secure: true,
    ...(format && resourceType !== "raw" ? { format } : {}),
  });

export const deleteChatFile = (publicId: string, resourceType: ChatResourceType) =>
  cloudinary.uploader.destroy(publicId, {
    resource_type: resourceType,
    type: "authenticated",
    invalidate: true,
  });
