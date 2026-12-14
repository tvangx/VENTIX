import footballStadiumUrl from "@/assets/models/football-stadium.glb?url";

/** Mô hình 3D có sẵn trên web. `layout.model_3d.key` chỉ chọn trong danh sách này, không nhận URL. */
export interface StadiumModel {
  url: string;
  /** Tên phần trung tâm trên sơ đồ 2D, thay cho "Sân khấu". */
  stageLabel: string;
  /** Ghi nguồn theo giấy phép của mô hình. */
  credit: {
    title: string;
    author: string;
    sourceUrl: string;
    license: string;
    licenseUrl: string;
    changes: string;
  };
}

const MODELS: ReadonlyMap<string, StadiumModel> = new Map([
  [
    "football-stadium",
    {
      url: footballStadiumUrl,
      stageLabel: "Sân cỏ",
      credit: {
        title: "Camp Nou Stadium",
        author: "farhad.Guli",
        sourceUrl:
          "https://sketchfab.com/3d-models/camp-nou-stadium-37c9bfbd9ee64b90bd67ab7f500317e1",
        license: "CC BY 4.0",
        licenseUrl: "https://creativecommons.org/licenses/by/4.0/",
        changes: "đã chỉnh sửa: tách khán đài, bỏ ảnh phủ và nhãn hiệu, dựng lại sân cỏ",
      },
    },
  ],
]);

export function stadiumModel(key: string | undefined): StadiumModel | null {
  return (key && MODELS.get(key)) || null;
}
