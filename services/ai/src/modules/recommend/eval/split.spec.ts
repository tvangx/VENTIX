import { historiesOf, leaveLastOut } from "./split";

const e = (userId: string, itemId: string, ts: number) => ({ userId, itemId, ts });

describe("leaveLastOut", () => {
  const data = [
    e("u1", "c", 30),
    e("u1", "a", 10),
    e("u1", "b", 20),
    e("u1", "a", 40),
    e("u2", "x", 5),
  ];

  it("holds out the last distinct item by time and keeps first occurrences only", () => {
    const { train, targets } = leaveLastOut(data);
    expect(targets.get("u1")).toBe("c");
    expect(targets.has("u2")).toBe(false); // only one item: all in train
    expect(historiesOf(train).get("u1")).toEqual(["a", "b"]);
    expect(historiesOf(train).get("u2")).toEqual(["x"]);
  });

  it("nested split gives a validation item disjoint from the test item and its train", () => {
    const test = leaveLastOut(data);
    const validation = leaveLastOut(test.train);
    expect(validation.targets.get("u1")).toBe("b");
    const valTrain = validation.train.filter((x) => x.userId === "u1").map((x) => x.itemId);
    expect(valTrain).toEqual(["a"]);
    expect(valTrain).not.toContain(test.targets.get("u1"));
  });
});
