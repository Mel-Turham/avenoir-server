import { v2 as cloudinary, type UploadApiResponse } from "cloudinary";
import { env } from "@/config/env";

cloudinary.config({
  cloud_name: env.CLOUDINARY_CLOUD_NAME,
  api_key: env.CLOUDINARY_API_KEY,
  api_secret: env.CLOUDINARY_API_SECRET,
  secure: true,
});

const AVATAR_FOLDER = `${env.CLOUDINARY_FOLDER}/avatars`;
const AVATAR_SIZE = 512;

export const avatarPublicId = (userId: string) => `${AVATAR_FOLDER}/${userId}`;

export const uploadAvatar = (userId: string, buffer: Buffer) =>
  new Promise<UploadApiResponse>((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        public_id: avatarPublicId(userId),
        asset_folder: AVATAR_FOLDER,
        resource_type: "image",
        overwrite: true,
        invalidate: true,
        // Pas de `allowed_formats` : il désactive la conversion en WebP.
        // Le type réel du fichier est déjà vérifié par le middleware upload-image.
        transformation: [
          {
            width: AVATAR_SIZE,
            height: AVATAR_SIZE,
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

export const deleteAvatar = (userId: string) =>
  cloudinary.uploader.destroy(avatarPublicId(userId), {
    resource_type: "image",
    invalidate: true,
  });
