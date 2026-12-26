import { pageWindowOf } from "./windowParam";

test("the address names the page of a window of its own", () => {
  expect(pageWindowOf("?window=history")).toBe("history");
  expect(pageWindowOf("?window=alerts")).toBe("alerts");
});

test("a page without a window, or none named, is the main window", () => {
  expect(pageWindowOf("?window=settings")).toBeNull();
  expect(pageWindowOf("?window=")).toBeNull();
  expect(pageWindowOf("?page=history")).toBeNull();
  expect(pageWindowOf("")).toBeNull();
});
