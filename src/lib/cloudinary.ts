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
