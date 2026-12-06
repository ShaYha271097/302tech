
import { NextResponse } from "next/server";
import clientPromise from "@/lib/mongodb";
import { ObjectId } from "mongodb";
import { DeleteObjectCommand } from "@aws-sdk/client-s3";
import { r2, R2_BUCKET_NAME } from "@/lib/r2";

export async function POST(req: Request) {
  try {
    const { ids } = await req.json();

    if (!Array.isArray(ids) || ids.length === 0) {
      return NextResponse.json(
        { message: "Không có dữ liệu" },
        { status: 400 }
      );
    }

    // Kiểm tra ID hợp lệ
    if (
      !ids.every(
        (id: string) => typeof id === "string" && ObjectId.isValid(id)
      )
    ) {
      return NextResponse.json(
        { message: "ID sản phẩm không hợp lệ" },
        { status: 400 }
      );
    }

    const client = await clientPromise;
    const db = client.db("laptop-shop");

    const objectIds = ids.map((id: string) => new ObjectId(id));

    // 1. Lấy sản phẩm trước khi xóa
    const products = await db
      .collection("products")
      .find({
        _id: { $in: objectIds },
      })
      .toArray();

    // 2. Xóa sản phẩm trong MongoDB
    const result = await db.collection("products").deleteMany({
      _id: { $in: objectIds },
    });

    // 3. Thu thập ảnh R2
    if (result.deletedCount > 0) {
      const r2Keys = new Set<string>();

      products.forEach((product: any) => {
        const images = [
          product.mainImage,
          ...(Array.isArray(product.gallery) ? product.gallery : []),
          ...(Array.isArray(product.descriptionImages)
            ? product.descriptionImages
            : []),
        ];

        images.forEach((img: any) => {
          if (!img?.url) return;

          try {
            const url = new URL(img.url);

            if (url.hostname !== "images.302tech.vn") return;

            const key = decodeURIComponent(url.pathname.slice(1));

            if (key) {
              r2Keys.add(key);
            }
          } catch (error) {
            console.error("R2 URL không hợp lệ:", img.url, error);
          }
        });
      });

      // 4. Xóa ảnh trên Cloudflare R2
      const deleteResults = await Promise.allSettled(
        [...r2Keys].map((key) =>
          r2.send(
            new DeleteObjectCommand({
              Bucket: R2_BUCKET_NAME,
              Key: key,
            })
          )
        )
      );

      deleteResults.forEach((result, index) => {
        if (result.status === "rejected") {
          console.error(
            "R2 Delete Error:",
            [...r2Keys][index],
            result.reason
          );
        }
      });
    }

    return NextResponse.json({
      message: "Xóa thành công",
      deletedCount: result.deletedCount,
    });
  } catch (error) {
    console.error("Delete Product Error:", error);

    return NextResponse.json(
      {
        message: "Lỗi server",
        error: String(error),
      },
      { status: 500 }
    );
  }
}
