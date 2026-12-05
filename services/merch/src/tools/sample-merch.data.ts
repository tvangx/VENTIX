// Sinh từ services/event/src/tools/real-venues.data.ts: QID + địa điểm thật (Wikidata, CC0) và ID sự kiện mẫu
// của T-209 (cùng công thức stableId("event", qid) của Event). Merch không đọc DB của Event.
export interface SampleMerchEvent {
  qid: string;
  eventId: string;
  venue: string;
}

export const sampleMerchEvents: readonly SampleMerchEvent[] = [
  {
    qid: "Q10751146",
    eventId: "37737c6e-7d28-5fa3-8c3d-d6ccc32c26a1",
    venue: "Cung Văn hóa Hữu nghị Hà Nội",
  },
  {
    qid: "Q10751147",
    eventId: "e29d65f2-e4a4-5a03-8b2a-8e18dff9359c",
    venue: "Cung Văn hóa Lao động Thành phố Hồ Chí Minh",
  },
  {
    qid: "Q10751151",
    eventId: "f87b3fc4-514f-577d-8b66-4bd4fbb02b95",
    venue: "Cung thi đấu điền kinh trong nhà Mỹ Đình",
  },
  {
    qid: "Q10800798",
    eventId: "3f039b00-da4e-5cb6-8561-ff68c42cfb68",
    venue: "Nhà Văn hóa Thanh Niên Thành phố Hồ Chí Minh",
  },
  {
    qid: "Q10800814",
    eventId: "1ed6a27f-9070-588f-a50d-2099d838369e",
    venue: "Nhà hát Bến Thành",
  },
  {
    qid: "Q10800829",
    eventId: "31e73523-4ecb-57ee-88da-7b42851634d6",
    venue: "Nhà hát cải lương Trần Hữu Trang",
  },
  {
    qid: "Q10800831",
    eventId: "31f6509c-f46f-5da4-b300-82a7c059ed51",
    venue: "Nhà hát Hòa Bình",
  },
  {
    qid: "Q10812079",
    eventId: "7b127c8b-0c98-5894-bcd3-62beec38498e",
    venue: "Rạp Công Nhân",
  },
  {
    qid: "Q10822664",
    eventId: "0952abef-258b-5c6b-a5a3-35fdd0016407",
    venue: "Sân vận động Cần Thơ",
  },
  {
    qid: "Q10822667",
    eventId: "5875d390-28ba-5519-94de-241a4197ec20",
    venue: "Sân vận động Ninh Bình",
  },
  {
    qid: "Q10822668",
    eventId: "db8c248a-a665-57f9-8a1c-b2865e4ecf6f",
    venue: "Sân vận động Rạch Giá",
  },
  {
    qid: "Q10822672",
    eventId: "8ef727db-db46-585f-8375-80876d1dda2f",
    venue: "Sân vận động Tiền Giang",
  },
  {
    qid: "Q109436207",
    eventId: "fed0c692-0ee7-5c04-9126-2887f5c7ae98",
    venue: "Sân vận động Việt Trì",
  },
  {
    qid: "Q113377179",
    eventId: "90ad4cf7-099c-5cae-af05-47ea6bd87126",
    venue: "Trung tâm Nghệ thuật đương đại Vincom",
  },
  {
    qid: "Q113449918",
    eventId: "128f4c1e-77d3-5c95-963c-0fca8a67957d",
    venue: "Sân vận động Hà Tĩnh",
  },
  {
    qid: "Q113681668",
    eventId: "8b249fd0-b9f8-5278-90eb-e1a28863e6e7",
    venue: "Tien Son Sport Center",
  },
  {
    qid: "Q1150956",
    eventId: "6ad388b6-e153-588b-a1e4-227446342eb4",
    venue: "Sân vận động quốc gia Mỹ Đình",
  },
  {
    qid: "Q116890004",
    eventId: "9dee2383-d865-528f-913d-be447b9cd674",
    venue: "Tay Ninh Stadium",
  },
  {
    qid: "Q1186043",
    eventId: "8082feb0-2836-5b71-b051-3348c714014b",
    venue: "Nhà hát Lớn Hà Nội",
  },
  {
    qid: "Q121028091",
    eventId: "91339e8e-3d4e-57ac-9557-e72520f71df1",
    venue: "Phan Dinh Phung Indoor Stadium",
  },
  {
    qid: "Q123262429",
    eventId: "7b6d636a-5de5-5809-b881-0c15e1c3c39f",
    venue: "Vietnam Contempory Art Theatre - Lotus Water Puppet Center",
  },
  {
    qid: "Q124395205",
    eventId: "715b13fb-c254-522b-8bb0-0f1bf503fcaf",
    venue: "Bắc Giang Gymnasium",
  },
  {
    qid: "Q124434928",
    eventId: "aa354c87-de68-599c-83b1-f9df909916c5",
    venue: "Sân vận động Ninh Thuận",
  },
  {
    qid: "Q131077843",
    eventId: "b1645ac9-fb65-56c6-885a-7838f973bbfb",
    venue: "Bắc Ninh Sports Stadium",
  },
  {
    qid: "Q131450396",
    eventId: "34de37ef-94ad-5c39-96ef-5a7a1add3267",
    venue: "Ninh Bình Indoor Stadium",
  },
  {
    qid: "Q132529800",
    eventId: "c5037001-e415-5c17-a869-111b10f00716",
    venue: "Trịnh Hoài Đức Gymnasium",
  },
  {
    qid: "Q132559798",
    eventId: "64ff6f04-8c7d-58b6-9cbd-4ef8b3c412d5",
    venue: "Nguyễn Tri Phương Stadium",
  },
  {
    qid: "Q135438798",
    eventId: "ea95fad2-038a-52b9-95d9-d3f13a58174e",
    venue: "Sân vận động Hoài Đức",
  },
  {
    qid: "Q135438868",
    eventId: "ef7606ee-91c8-5c06-8f59-6eb7e4bf8b53",
    venue: "Sân vận động Phan Thiết",
  },
  {
    qid: "Q1817188",
    eventId: "619387a1-d688-5b57-bd1a-fadf12c085cb",
    venue: "Sân vận động Hàng Đẫy",
  },
  {
    qid: "Q18207285",
    eventId: "b0767f91-8824-5f7f-b4ba-da5ad122211b",
    venue: "Nhà thi đấu Phú Thọ",
  },
  {
    qid: "Q19457544",
    eventId: "0730ba1f-76d5-52f4-9b24-fb7dac50c271",
    venue: "Sân vận động Cẩm Phả",
  },
  {
    qid: "Q1949129",
    eventId: "d524c7f2-3d32-5b5f-bd58-33747cc618cb",
    venue: "Nhà hát Sài Gòn",
  },
  {
    qid: "Q19578021",
    eventId: "b291abe8-82f0-5e44-a122-8fb21c96a41f",
    venue: "Sân vận động Tam Kỳ",
  },
  {
    qid: "Q2051647",
    eventId: "0995c9a8-7e42-5550-a714-4f4cfa7a7ec5",
    venue: "Sân vận động Thống Nhất",
  },
  {
    qid: "Q2524171",
    eventId: "033a02fc-d32f-5af1-8f09-abca79189873",
    venue: "Sân vận động Đồng Nai",
  },
  {
    qid: "Q2770718",
    eventId: "15b7e48a-0335-5e45-b4bd-7e1247a49506",
    venue: "Sân vận động Quân khu 7",
  },
  {
    qid: "Q28197235",
    eventId: "b9e4d2c8-3834-5d48-a347-e6b2f122cfbc",
    venue: "Sân vận động Hòa Xuân",
  },
  {
    qid: "Q30920811",
    eventId: "d7ad79d8-b3c8-590f-9ff0-6407fa530ef3",
    venue: "Sân vận động Bình Phước",
  },
  {
    qid: "Q3277621",
    eventId: "9bdfe9a9-2e0a-5b85-89b8-a94c7c21eb16",
    venue: "Sân vận động Vinh",
  },
  {
    qid: "Q3277766",
    eventId: "9730be16-d356-52f3-927e-0975a5be76be",
    venue: "Sân vận động Lạch Tray",
  },
  {
    qid: "Q36176312",
    eventId: "faadbad9-f17d-5fa9-aa9a-f83318da4417",
    venue: "Trung tâm Chiếu phim Quốc gia",
  },
  {
    qid: "Q36176388",
    eventId: "6c90c1ad-cac6-5c76-b009-db0a35286dd9",
    venue: "MACV Theatre",
  },
  {
    qid: "Q4115591",
    eventId: "6e89d0cb-28d7-5d7e-bfa4-c6314bd61567",
    venue: "Sân vận động Thiên Trường",
  },
  {
    qid: "Q43201630",
    eventId: "f41be86a-08e7-5f0d-bd30-46b1cc8cfa0c",
    venue: "Youth Theatre",
  },
  {
    qid: "Q48815314",
    eventId: "f85e85f7-6b35-5e46-b65d-5786036ebbbe",
    venue: "Nhà Thiếu nhi Thành phố Hồ Chí Minh",
  },
  {
    qid: "Q5034301",
    eventId: "e50d0db5-3b9f-5fa4-a506-935314873354",
    venue: "Sân vận động Cao Lãnh",
  },
  {
    qid: "Q5095075",
    eventId: "b6e9a973-bf81-5c63-bda3-0cfe4281fd07",
    venue: "Sân vận động Chi Lăng",
  },
  {
    qid: "Q5335653",
    eventId: "67262c38-d8a0-5ff8-a7d6-47057a3677e2",
    venue: "Lam Sơn stadium",
  },
  {
    qid: "Q5574748",
    eventId: "6ee065a0-9b44-5d37-a810-b0bafcbdcfb6",
    venue: "Sân vận động Gò Đậu",
  },
  {
    qid: "Q5639462",
    eventId: "3e4e983c-7f65-5f9e-a870-09f74ffd26c8",
    venue: "Nhà hát lớn Hải Phòng",
  },
  {
    qid: "Q56628040",
    eventId: "28168afe-c16d-58df-9ac8-c425dd1458e4",
    venue: "Municipal Theatre of Phan Thiet",
  },
  {
    qid: "Q56628041",
    eventId: "3ba1a886-1f94-58b5-9dcc-318330870e80",
    venue: "Chinese Theatre of Cholon",
  },
  {
    qid: "Q5929707",
    eventId: "02db4a34-63a8-5eac-904d-ed4acafd547b",
    venue: "Sân vận động Tự Do",
  },
  {
    qid: "Q5930497",
    eventId: "9d4b1b8e-ac45-53a0-8652-e80b1ec459a8",
    venue: "Sân vận động Long An",
  },
  {
    qid: "Q7023325",
    eventId: "f69ea504-9c58-5b67-ab43-92d290e274fd",
    venue: "Sân vận động 19 tháng 8",
  },
  {
    qid: "Q7204458",
    eventId: "8ad0f238-db72-5404-825d-cb256a982acd",
    venue: "Sân vận động Pleiku",
  },
  {
    qid: "Q7273047",
    eventId: "26aee5f3-2d0d-59dd-8f91-223ed3d5e1eb",
    venue: "Sân vận động Qui Nhơn",
  },
  {
    qid: "Q76815565",
    eventId: "08c7c9f2-30c4-5c3b-a3b4-c80ec2fee878",
    venue: "Nhà thi đấu Tây Hồ",
  },
  {
    qid: "Q7682018",
    eventId: "37fa7a8d-2baf-5a05-8534-5ab6e49b097e",
    venue: "Nhà thi đấu Tân Bình",
  },
  {
    qid: "Q7710351",
    eventId: "510e1d19-3b5d-5100-98ab-cb1945269fbf",
    venue: "Sân vận động Thanh Hóa",
  },
  {
    qid: "Q99472085",
    eventId: "941d7650-8ee7-5d2a-b6df-c9f56b509f80",
    venue: "Nhà hát Sông Hương",
  },
];
