
import clientPromise from "@/lib/mongodb";
import { NextResponse, NextRequest } from "next/server";
import { ObjectId } from "mongodb";
import { DeleteObjectCommand } from "@aws-sdk/client-s3";
import { r2, R2_BUCKET_NAME } from "@/lib/r2";

type Image = {
  url?: string;
  publicId?: string;
};

function getR2Key(img: Image | null | undefined): string | null {
  if (!img?.url) return null;

  try {
    const url = new URL(img.url);

    if (url.hostname !== "images.302tech.vn") {
      return null;
    }

    const key = decodeURIComponent(url.pathname.slice(1));

    return key || null;
  } catch {
    return null;
  }
}

export async function PUT(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;

    // Kiểm tra ID
    if (!ObjectId.isValid(id)) {
      return NextResponse.json(
        { message: "ID không hợp lệ" },
        { status: 400 }
      );
    }

    const client = await clientPromise;
    const db = client.db("laptop-shop");

    // Lấy sản phẩm cũ
    const oldProduct = await db.collection("products").findOne({
      _id: new ObjectId(id),
    });

    if (!oldProduct) {
      return NextResponse.json(
        { message: "Không tìm thấy sản phẩm" },
        { status: 404 }
      );
    }

    const body = await req.json();

    const {
      name,
      brandId,
      mainImage,
      gallery,
      variants,
      description,
      descriptionImages,
      categoryIds,
    } = body;

    // Validate tên
    if (
      typeof name !== "string" ||
      name.trim().length < 5
    ) {
      return NextResponse.json(
        { message: "Tên không hợp lệ" },
        { status: 400 }
      );
    }

    // Validate brand
    if (
      typeof brandId !== "string" ||
      !ObjectId.isValid(brandId)
    ) {
      return NextResponse.json(
        { message: "Thiếu hoặc sai brand" },
        { status: 400 }
      );
    }

    // Validate category
    if (
      categoryIds !== undefined &&
      (
        !Array.isArray(categoryIds) ||
        !categoryIds.every(
          (categoryId: unknown) =>
            typeof categoryId === "string" &&
            ObjectId.isValid(categoryId)
        )
      )
    ) {
      return NextResponse.json(
        { message: "Danh mục không hợp lệ" },
        { status: 400 }
      );
    }

    const validCategoryIds: ObjectId[] = [
      ...new Set<string>(categoryIds ?? []),
    ].map((categoryId) => new ObjectId(categoryId));

    // Validate cấu hình
    if (!Array.isArray(variants) || variants.length === 0) {
      return NextResponse.json(
        { message: "Chưa có cấu hình" },
        { status: 400 }
      );
    }

    // Validate danh sách ảnh
    if (
      (gallery !== undefined && !Array.isArray(gallery)) ||
      (descriptionImages !== undefined &&
        !Array.isArray(descriptionImages))
    ) {
      return NextResponse.json(
        { message: "Danh sách ảnh không hợp lệ" },
        { status: 400 }
      );
    }

    // Dữ liệu cập nhật
    const updateData = {
      name: name.trim(),
      brandId: new ObjectId(brandId),
      categoryIds: validCategoryIds,
      slug: body.slug,

      mainImage,
      gallery,
      variants,

      isHot: body.isHot ?? false,
      isNew: body.isNew ?? false,
      isActive: body.isActive ?? true,

      description: description || "",
      descriptionImages: descriptionImages || [],

      updatedAt: new Date(),
    };

    // Cập nhật MongoDB
    const result = await db.collection("products").updateOne(
      { _id: new ObjectId(id) },
      { $set: updateData }
    );

    if (result.matchedCount === 0) {
      return NextResponse.json(
        { message: "Không tìm thấy sản phẩm" },
        { status: 404 }
      );
    }

    // ==========================================
    // ẢNH CŨ
    // ==========================================

    const oldImages: Image[] = [
      oldProduct.mainImage,
      ...(Array.isArray(oldProduct.gallery)
        ? oldProduct.gallery
        : []),
      ...(Array.isArray(oldProduct.descriptionImages)
        ? oldProduct.descriptionImages
        : []),
    ];

    // ==========================================
    // ẢNH MỚI
    // ==========================================

    const newImages: Image[] = [
      mainImage,
      ...(Array.isArray(gallery) ? gallery : []),
      ...(Array.isArray(descriptionImages)
        ? descriptionImages
        : []),
    ];

    // ==========================================
    // TẬP HỢP URL ẢNH MỚI
    // ==========================================

    const newImageUrls = new Set(
      newImages
        .filter((img) => img?.url)
        .map((img) => img.url)
    );

    // ==========================================
    // TÌM ẢNH R2 ĐÃ BỊ XÓA
    // ==========================================

    const removedR2Keys = new Set<string>();

    oldImages.forEach((img) => {
      if (!img?.url) return;

      // Ảnh vẫn còn trong sản phẩm thì không xóa
      if (newImageUrls.has(img.url)) return;

      const key = getR2Key(img);

      if (key) {
        removedR2Keys.add(key);
      }
    });

    // ==========================================
    // XÓA ẢNH TRÊN CLOUDFLARE R2
    // ==========================================

    const deleteResults = await Promise.allSettled(
      [...removedR2Keys].map((key) =>
        r2.send(
          new DeleteObjectCommand({
            Bucket: R2_BUCKET_NAME,
            Key: key,
          })
        )
      )
    );

    deleteResults.forEach((deleteResult, index) => {
      if (deleteResult.status === "rejected") {
        console.error(
          "R2 Delete Error:",
          [...removedR2Keys][index],
          deleteResult.reason
        );
      }
    });

    return NextResponse.json({
      message: "Cập nhật thành công",
    });

  } catch (error) {
    console.error("Update Product Error:", error);

    return NextResponse.json(
      {
        message: "Lỗi server",
        error: String(error),
      },
      { status: 500 }
    );
  }
}
