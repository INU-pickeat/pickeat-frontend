import { test, expect } from "@playwright/test";

/** 브라우저에서 실제 인코딩한 이미지 준비 */
async function prepareImage(page, { width = 2400, height = 1600, type = "image/jpeg" } = {}) {
  return page.evaluate(async ({ width, height, type }) => {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    const pixels = context.createImageData(width, height);
    for (let i = 0; i < pixels.data.length; i += 4) {
      const pixel = i / 4;
      pixels.data[i] = (pixel * 13) % 256;
      pixels.data[i + 1] = (Math.floor(pixel / width) * 29) % 256;
      pixels.data[i + 2] = (pixel * 7) % 256;
      pixels.data[i + 3] = 255;
    }
    context.putImageData(pixels, 0, 0);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, type, 1));
    window.compressionInput = new File([blob], "original", { type: blob.type });
    canvas.width = canvas.height = 0;
    return { size: blob.size, type: blob.type };
  }, { width, height, type });
}

test.beforeEach(async ({ page }) => {
  // 외부 서버에 기록·업로드 요청을 보내지 않음
  await page.route("**/v1/**", (route) => route.abort());
  await page.goto("/login");
});

for (const [width, height, expectedWidth, expectedHeight] of [[2400, 1600, 1280, 853], [1600, 2400, 853, 1280], [320, 200, 320, 200]]) {
  test(`JPEG 해상도와 비율 유지 (${width}×${height})`, async ({ page }) => {
    const original = await prepareImage(page, { width, height });
    const result = await page.evaluate(async () => {
      const { compressImage } = await import("/src/utils/imageCompression.js");
      const file = await compressImage(window.compressionInput);
      const bitmap = await createImageBitmap(file);
      const info = { width: bitmap.width, height: bitmap.height, size: file.size, type: file.type };
      bitmap.close();
      return info;
    });
    expect(result).toMatchObject({ width: expectedWidth, height: expectedHeight, type: "image/jpeg" });
    if (width > 1280 || height > 1280) expect(result.size).toBeLessThan(original.size);
    console.log(JSON.stringify({ input: `${width}x${height}`, originalBytes: original.size, compressedBytes: result.size }));
  });
}

/** 발급 요청과 저장소 PUT의 실제 파일 확인 */
async function mockUpload(page, expectedType) {
  const state = { body: null, bytes: null, contentType: null };
  await page.route("**/v1/reviews/images/upload-urls", (route) => {
    state.body = route.request().postDataJSON();
    return route.fulfill({ json: { uploads: [{ uploadUrl: "http://localhost:5173/compression-upload", imageUrl: "https://images.test/review.jpg", contentType: expectedType }] } });
  });
  await page.route("**/compression-upload", (route) => {
    expect(route.request().method()).toBe("PUT");
    expect(route.request().headers().authorization).toBeUndefined();
    state.bytes = route.request().postDataBuffer();
    state.contentType = route.request().headers()["content-type"];
    return route.fulfill({ status: 200 });
  });
  return state;
}

test("압축한 JPEG를 발급 시 동일한 Content-Type으로 업로드", async ({ page }) => {
  const original = await prepareImage(page);
  const upload = await mockUpload(page, "image/jpeg");
  const result = await page.evaluate(async () => {
    const { uploadReviewImage } = await import("/src/api/reviewImages.js");
    return uploadReviewImage(window.compressionInput);
  });
  expect(result).toBe("https://images.test/review.jpg");
  expect(upload.body).toEqual({ contentTypes: ["image/jpeg"] });
  expect(upload.contentType).toBe("image/jpeg");
  expect(upload.bytes.length).toBeLessThan(original.size);
  const uploadedSize = await page.evaluate(async (bytes) => {
    const bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes)], { type: "image/jpeg" }));
    const size = [bitmap.width, bitmap.height];
    bitmap.close();
    return size;
  }, Array.from(upload.bytes));
  expect(uploadedSize).toEqual([1280, 853]);
});

for (const type of ["image/png", "image/webp"]) {
  test(`${type}은 원본 그대로 업로드`, async ({ page }) => {
    const original = await prepareImage(page, { width: 100, height: 80, type });
    const upload = await mockUpload(page, type);
    const expectedBytes = await page.evaluate(async () => Array.from(new Uint8Array(await window.compressionInput.arrayBuffer())));
    await page.evaluate(async () => {
      const { uploadReviewImage } = await import("/src/api/reviewImages.js");
      await uploadReviewImage(window.compressionInput);
    });
    expect(upload.body).toEqual({ contentTypes: [type] });
    expect(upload.contentType).toBe(type);
    expect(upload.bytes.length).toBe(original.size);
    expect(Array.from(upload.bytes)).toEqual(expectedBytes);
  });
}

for (const failure of ["encode", "context", "larger"]) {
  test(`변환 ${failure} 시 원본 JPEG로 업로드`, async ({ page }) => {
    await prepareImage(page, { width: 80, height: 60 });
    const expectedBytes = await page.evaluate(async () => Array.from(new Uint8Array(await window.compressionInput.arrayBuffer())));
    const upload = await mockUpload(page, "image/jpeg");
    await page.evaluate(async (failure) => {
      const originalToBlob = HTMLCanvasElement.prototype.toBlob;
      const originalGetContext = HTMLCanvasElement.prototype.getContext;
      try {
        if (failure === "context") HTMLCanvasElement.prototype.getContext = () => null;
        else HTMLCanvasElement.prototype.toBlob = function (callback) {
          callback(failure === "encode" ? null : new Blob([new Uint8Array(window.compressionInput.size + 100)], { type: "image/jpeg" }));
        };
        const { uploadReviewImage } = await import("/src/api/reviewImages.js");
        await uploadReviewImage(window.compressionInput);
      } finally {
        HTMLCanvasElement.prototype.toBlob = originalToBlob;
        HTMLCanvasElement.prototype.getContext = originalGetContext;
      }
    }, failure);
    expect(upload.contentType).toBe("image/jpeg");
    expect(Array.from(upload.bytes)).toEqual(expectedBytes);
  });
}

test("손상된 JPEG도 변환 실패 시 원본으로 전달", async ({ page }) => {
  const upload = await mockUpload(page, "image/jpeg");
  await page.evaluate(async () => {
    const { uploadReviewImage } = await import("/src/api/reviewImages.js");
    await uploadReviewImage(new File(["broken-jpeg"], "broken.jpg", { type: "image/jpeg" }));
  });
  expect(upload.bytes.toString()).toBe("broken-jpeg");
});

test("JPEG 회전 정보(EXIF Orientation 6)를 반영", async ({ page }) => {
  await prepareImage(page, { width: 640, height: 320 });
  const size = await page.evaluate(async () => {
    const bytes = new Uint8Array(await window.compressionInput.arrayBuffer());
    const orientation = new Uint8Array([
      255, 225, 0, 34, 69, 120, 105, 102, 0, 0,
      73, 73, 42, 0, 8, 0, 0, 0, 1, 0,
      18, 1, 3, 0, 1, 0, 0, 0, 6, 0, 0, 0, 0, 0, 0, 0,
    ]);
    const file = new File([bytes.slice(0, 2), orientation, bytes.slice(2)], "rotated.jpg", { type: "image/jpeg" });
    const { compressImage } = await import("/src/utils/imageCompression.js");
    const result = await compressImage(file);
    const bitmap = await createImageBitmap(result);
    const size = [bitmap.width, bitmap.height];
    bitmap.close();
    return size;
  });
  expect(size).toEqual([320, 640]);
});

for (const broken of [false, true]) {
  test(`이미지 로딩 ${broken ? "실패" : "성공"} 시 임시 URL 해제`, async ({ page }) => {
    await prepareImage(page, { width: 80, height: 60 });
    const urls = await page.evaluate(async (broken) => {
      const create = URL.createObjectURL;
      const revoke = URL.revokeObjectURL;
      const created = [];
      const revoked = [];
      URL.createObjectURL = (file) => {
        const url = create.call(URL, file);
        created.push(url);
        return url;
      };
      URL.revokeObjectURL = (url) => {
        revoked.push(url);
        revoke.call(URL, url);
      };
      try {
        const { compressImage } = await import("/src/utils/imageCompression.js");
        await compressImage(broken ? new File(["broken"], "broken.jpg", { type: "image/jpeg" }) : window.compressionInput)
          .catch((error) => { if (!broken) throw error; });
      } finally {
        URL.createObjectURL = create;
        URL.revokeObjectURL = revoke;
      }
      return { created, revoked };
    }, broken);
    expect(urls.created).toHaveLength(1);
    expect(urls.revoked).toEqual(urls.created);
  });
}
