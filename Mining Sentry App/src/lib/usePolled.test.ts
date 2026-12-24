import { act, renderHook } from "@testing-library/react";
import { backend } from "../backend";
import { usePolled } from "./usePolled";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

test("a failed poll keeps the last figures and the next one asks again", async () => {
  const invoke = vi
    .spyOn(backend(), "invoke")
    .mockResolvedValueOnce(1)
    .mockRejectedValueOnce("the engine is busy")
    .mockResolvedValue(3);
  const { result, unmount } = renderHook(() => usePolled<number>("spike_data"));
  await pass(0);
  expect(result.current).toBe(1);
  await pass(1000);
  expect(invoke).toHaveBeenCalledTimes(2);
  expect(result.current).toBe(1);
  await pass(1000);
  expect(invoke).toHaveBeenCalledTimes(3);
  expect(result.current).toBe(3);
  unmount();
  await pass(3000);
  expect(invoke).toHaveBeenCalledTimes(3);
});
