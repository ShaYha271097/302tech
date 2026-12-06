
import { PutObjectCommand } from "@aws-sdk/client-s3";
import { randomUUID } from "node:crypto";
import sharp from "sharp";

import { r2, R2_BUCKET_NAME, R2_PUBLIC_URL } from "@/lib/r2";

export const runtime = "nodejs";

const allowedTypes = [
  "product",
  "category",
  "brand",
  "slider",
  "banner",
];

const mimeTypes: Record<string, string> = {
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  avif: "image/avif",
  gif: "image/gif",
  tiff: "image/tiff",
};

export async function POST(req: Request) {
  try {
  
    const formData = await req.formData();

    const file = formData.get("file");
    const type = String(formData.get("type") || "other");

    if (!(file instanceof File)) {
      return Response.json(
        { error: "Không có file" },
        { status: 400 }
      );
    }

    if (!allowedTypes.includes(type)) {
      return Response.json(
        { error: "Loại ảnh không hợp lệ" },
        { status: 400 }
      );
    }

    if (!file.type.startsWith("image/")) {
      return Response.json(
        { error: "File không phải hình ảnh" },
        { status: 400 }
      );
    }

    const buffer = Buffer.from(await file.arrayBuffer());

    let outputBuffer: Buffer = buffer;
    let contentType = file.type;
    let extension = file.name.split(".").pop()?.toLowerCase() || "jpg";

    // Xử lý ảnh Category
    if (type === "category") {
      const result = await sharp(buffer)
        .resize(600, 400, {
          fit: "cover",
          position: "attention",
        })
        .toBuffer({ resolveWithObject: true });

      outputBuffer = result.data;
      extension = result.info.format;
      contentType = mimeTypes[extension] || "image/jpeg";
    }

    // Xử lý ảnh Brand
    if (type === "brand") {
      const result = await sharp(buffer)
        .resize(300, 300, {
          fit: "contain",
          background: "#ffffff",
        })
        .toBuffer({ resolveWithObject: true });

      outputBuffer = result.data;
      extension = result.info.format;
      contentType = mimeTypes[extension] || "image/jpeg";
    }

    const publicId = `uploads/${type}/${randomUUID()}.${extension}`;

    await r2.send(
      new PutObjectCommand({
        Bucket: R2_BUCKET_NAME,
        Key: publicId,
        Body: outputBuffer,
        ContentType: contentType,
        CacheControl: "public, max-age=31536000, immutable",
      })
    );
 
    const url = `${R2_PUBLIC_URL.replace(/\/$/, "")}/${publicId}`;

    return Response.json({
      url,
      publicId,
    });

  } catch (err) {
    console.error("R2 Upload Error:", err);

    return Response.json(
      {
        error: "Upload R2 thất bại",
        detail: String(err),
      },
      { status: 500 }
    );
  }
}
