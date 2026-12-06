import { api } from "./client";
import { putImage } from "./imageUpload";
import { compressImage } from "../utils/imageCompression";

/** 기록 사진 업로드 */
export async function uploadReviewImage(file, signal) {
  let uploadFile = file;

  // 이미지 해상도 변경 & 압축
  if (file.type === "image/jpeg") {
    try {
      const compressedFile = await compressImage(file);

      if (compressedFile.size < file.size) {
        uploadFile = compressedFile;
      }
    } catch (error) {
      console.warn("이미지 압축 실패, 원본 사용", error);
    }
  }

  const { data } = await api.post("/v1/reviews/images/upload-urls", { contentTypes: [uploadFile.type] }, { signal });

  if (!Array.isArray(data?.uploads) || data.uploads.length !== 1) throw new Error("INVALID_IMAGE_UPLOAD_RESPONSE");

  return putImage(uploadFile, data.uploads[0], signal);
}
