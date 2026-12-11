import { useState } from "react";
import { ImageDrop } from "@/components/ui/image-drop";
import { Button } from "@/components/ui/button";
import { bannerSrc } from "@/lib/catalog/sale";
import { useSaveEvent, useUploadBanner } from "@/lib/organizer/api";
import {
  BANNER_PRESIGN_LIMIT_BYTES,
  BANNER_TYPES,
  checkBannerFile,
  type BannerFileError,
} from "@/lib/organizer/banner-upload";
import { isVersionConflict, organizerErrorMessage } from "@/lib/organizer/errors";
import { FormAlert, StepHeading } from "./form-parts";
import type { StepProps } from "./wizard-page";

// Banner: kéo thả / chọn ảnh → xem trước 16:9 → tải lên (presign → PUT → confirm, xem lib/organizer/banner-upload.ts).
// Confirm tự gắn `banner_key` vào sự kiện. Bước này không bắt buộc để gửi duyệt.

const FILE_ERROR: Record<BannerFileError, string> = {
  type: "Chỉ nhận ảnh JPEG, PNG hoặc WebP.",
  size: `Ảnh tối đa ${BANNER_PRESIGN_LIMIT_BYTES / 1024 / 1024} MB.`,
  empty: "Tệp ảnh rỗng.",
};

interface Props extends StepProps {
  preview: string | null;
  onPreview: (objectUrl: string | null) => void;
}

export function BannerStep({
  organizerId,
  bundle,
  readOnly,
  onNext,
  onBack,
  onConflict,
  preview,
  onPreview,
}: Props) {
  const [file, setFile] = useState<File | null>(null);
  const [apiError, setApiError] = useState<string | null>(null);
  // URL ảnh đã tải lên trong lần mở này (server trả về sau confirm); API sự kiện chưa có URL ảnh.
  const [uploadedUrl, setUploadedUrl] = useState<string | null>(null);
  const uploadBanner = useUploadBanner(organizerId);
  const saveEvent = useSaveEvent(organizerId);
  const onError = (error: unknown) => {
    if (isVersionConflict(error)) onConflict(organizerErrorMessage(error));
    else setApiError(organizerErrorMessage(error));
  };

  const removeBanner = () => {
    setApiError(null);
    saveEvent.mutate(
      { id: bundle.event.id, body: { version: bundle.event.version, banner_key: null } },
      {
        onSuccess: () => {
          setUploadedUrl(null);
          onPreview(null);
        },
        onError,
      },
    );
  };

  /** Tải ảnh đang chọn; xong thì gọi `then` (ví dụ sang bước sau). */
  const upload = (then?: () => void) => {
    if (!file) return;
    setApiError(null);
    uploadBanner.mutate(
      { eventId: bundle.event.id, file, version: bundle.event.version },
      {
        onSuccess: (result) => {
          setFile(null);
          setUploadedUrl(result.banner_url);
          then?.();
        },
        onError,
      },
    );
  };

  // ImageDrop đã kiểm tra định dạng/dung lượng qua `validate` trước khi gọi `pick`.
  const pick = (picked: File | null) => {
    setApiError(null);
    setFile(picked);
    onPreview(picked ? URL.createObjectURL(picked) : null);
  };

  const hasBanner = bundle.event.banner_key !== null;
  const savedSrc = uploadedUrl ?? bannerSrc(bundle.event.banner_key, bundle.event.banner_url);

  return (
    <div className="flex flex-col gap-5">
      <StepHeading title="Banner">
        Ảnh ngang tỉ lệ 16:9 (ví dụ 1600×900), JPEG, PNG hoặc WebP, tối đa{" "}
        {BANNER_PRESIGN_LIMIT_BYTES / 1024 / 1024} MB (máy chủ có thể giới hạn thấp hơn và sẽ báo).
        Không bắt buộc để gửi duyệt.
      </StepHeading>

      {readOnly ? (
        preview || savedSrc ? (
          <img
            src={preview ?? savedSrc ?? ""}
            alt="Ảnh banner"
            className="aspect-[16/9] w-full max-w-2xl rounded-[1.25rem] bg-card object-cover"
          />
        ) : null
      ) : (
        <ImageDrop
          label="Chọn ảnh banner"
          hint="Kéo thả ảnh vào khung, hoặc bấm để chọn tệp. Ảnh mới thay ảnh cũ sau khi tải lên."
          accept={BANNER_TYPES.join(",")}
          aspect="aspect-[16/9]"
          className="max-w-2xl"
          value={file}
          currentUrl={savedSrc}
          currentAlt="Banner hiện tại của sự kiện"
          validate={(picked) => {
            const error = checkBannerFile(picked);
            return error ? FILE_ERROR[error] : null;
          }}
          onChange={pick}
        />
      )}

      <p role="status" className="m-0 font-semibold">
        {hasBanner ? "Sự kiện đã có banner." : "Sự kiện chưa có banner."}
        {file ? ` Ảnh “${file.name}” chưa tải lên.` : ""}
      </p>
      <FormAlert message={apiError} />

      <div className="flex flex-wrap justify-between gap-3">
        <Button type="button" variant="outline" size="lg" onClick={onBack}>
          ← Đợt mở bán
        </Button>
        <div className="flex flex-wrap gap-3">
          {hasBanner && !file && !readOnly ? (
            <Button
              type="button"
              variant="outline"
              size="lg"
              disabled={saveEvent.isPending}
              onClick={removeBanner}
            >
              {saveEvent.isPending ? "Đang gỡ…" : "Gỡ banner"}
            </Button>
          ) : null}
          {file && !readOnly ? (
            <Button
              type="button"
              variant="secondary"
              size="lg"
              disabled={uploadBanner.isPending}
              onClick={() => upload()}
            >
              {uploadBanner.isPending ? "Đang tải lên…" : "Tải ảnh lên"}
            </Button>
          ) : null}
          {/* Còn ảnh chưa tải lên: bấm Tiếp thì tải lên trước, không bỏ mất ảnh đã chọn. */}
          <Button
            type="button"
            size="lg"
            onClick={() => (file && !readOnly ? upload(onNext) : onNext())}
            disabled={uploadBanner.isPending}
          >
            {file && !readOnly
              ? "Tải lên và tiếp: Gửi duyệt →"
              : hasBanner
                ? "Tiếp: Gửi duyệt →"
                : "Bỏ qua, tiếp: Gửi duyệt →"}
          </Button>
        </div>
      </div>
    </div>
  );
}
