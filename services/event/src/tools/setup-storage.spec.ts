import { setupBannerBucket, publicReadPolicy } from "./setup-storage";

describe("T-209 setup storage", () => {
  it("policy chỉ cho GetObject ẩn danh trên public/*", () => {
    const policy = JSON.parse(publicReadPolicy("event-banners"));
    expect(policy.Statement).toHaveLength(1);
    expect(policy.Statement[0].Action).toEqual(["s3:GetObject"]);
    expect(policy.Statement[0].Resource).toEqual(["arn:aws:s3:::event-banners/public/*"]);
  });

  it("tạo bucket rồi đặt policy; chạy lại khi bucket đã có vẫn đặt policy", async () => {
    const send = jest.fn().mockResolvedValue({});
    await expect(setupBannerBucket({ send } as never, "event-banners")).resolves.toEqual({
      created: true,
    });
    expect(send).toHaveBeenCalledTimes(2);

    const again = jest
      .fn()
      .mockRejectedValueOnce(
        Object.assign(new Error("exists"), { name: "BucketAlreadyOwnedByYou" }),
      )
      .mockResolvedValueOnce({});
    await expect(setupBannerBucket({ send: again } as never, "event-banners")).resolves.toEqual({
      created: false,
    });
    expect(again).toHaveBeenCalledTimes(2);
  });

  it("lỗi khác (sai credential, MinIO tắt) được ném ra, không đặt policy", async () => {
    const send = jest
      .fn()
      .mockRejectedValue(Object.assign(new Error("denied"), { name: "AccessDenied" }));
    await expect(setupBannerBucket({ send } as never, "event-banners")).rejects.toThrow("denied");
    expect(send).toHaveBeenCalledTimes(1);
  });
});
