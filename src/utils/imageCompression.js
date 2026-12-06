/** 변환할 이미지 해상도 계산 */
function calculateImageSize(width, height, maxSize) {
  const standard = Math.max(width, height);
  if (standard <= maxSize) return { width, height };

  const ratio = maxSize / standard;
  return {
    width: Math.max(Math.round(width * ratio), 1),
    height: Math.max(Math.round(height * ratio), 1),
  };
}

/** 이미지 불러오기 */
function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();

    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve(image);
    };

    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("이미지 로딩 실패"));
    };

    image.src = url;
  });
}

/** 이미지 해상도 변경 */
async function resizeImage(file, maxSize = 1280) {
  const image = await loadImage(file);

  // 새로운 해상도 계산
  const { width, height } = calculateImageSize(image.naturalWidth, image.naturalHeight, maxSize);

  // Canvas 설정
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;

  const ctx = canvas.getContext("2d");
  if (ctx === null) throw new Error("Context를 가져올 수 없습니다.");

  // 축소된 이미지 그리기
  ctx.drawImage(image, 0, 0, width, height);

  return canvas;
}

/** 이미지 압축 */
function canvasToBlob(canvas, type = "image/jpeg", quality = 0.8) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob === null) {
          reject(new Error("이미지 변환 실패"));
        } else {
          resolve(blob);
        }
      },
      type,
      quality,
    );
  });
}

/** 압축 이미지를 새 파일로 변경 */
export async function compressImage(file, maxSize = 1280, quality = 0.8) {
  const canvas = await resizeImage(file, maxSize);
  const blob = await canvasToBlob(canvas, "image/jpeg", quality);

  // Blob을 새로운 File로 변환
  const newFile = new File([blob], "compressed.jpg", { type: blob.type });

  return newFile;
}
