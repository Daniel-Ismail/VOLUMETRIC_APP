import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { backend } from "../../backend";
import type { DataQuery } from "../../backend/types";
import { mockSettings } from "../../panels/testing";
import { useApp } from "../../state/store";
import { DataPage } from "./DataPage";
import { giveSize } from "./testing";

beforeEach(async () => {
  localStorage.clear();
  giveSize();
  useApp.setState({ page: "data", dataTab: "minutes", maximised: {}, dialog: null, toasts: [] });
  useApp.getState().setSettings(await mockSettings());
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function show() {
  const invoke = vi.spyOn(backend(), "invoke");
  render(<DataPage />);
  fireEvent.click(screen.getByRole("button", { name: "Last 7 days" }));
  await screen.findByText(/^Showing 500 of/);
  return invoke;
}

function titles(): (string | null)[] {
  return screen.getAllByRole("columnheader").map((h) => h.textContent);
}

function toasts() {
  return useApp.getState().toasts.map((t) => [t.text, t.tone]);
}

test("copy puts a TSV of the loaded rows on the clipboard", async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  await show();
  fireEvent.click(screen.getByRole("button", { name: "Copy" }));
  await waitFor(() => expect(toasts()).toEqual([["Copied 500 rows", "ok"]]));
  const lines = (writeText.mock.calls[0][0] as string).split("\n");
  expect(lines[0]).toBe("Minute\tVolume (L)\tMass (t)\tBelt speed (mm/h)\tLive (s)\tCentre (mm)\tWander (mm)\tWarnings (s)");
  expect(lines).toHaveLength(501);
  expect(lines[1].split("\t")).toHaveLength(8);
});

test("the export takes the whole view and tells the path", async () => {
  const invoke = await show();
  fireEvent.click(screen.getByRole("button", { name: "Export CSV" }));
  expect(screen.getByRole("button", { name: "Export CSV" })).toBeDisabled();
  await waitFor(() => expect(toasts()).toHaveLength(1));
  expect(toasts()[0][0]).toMatch(/^Exported to C:\\MiningSentry\\exports\\data_minutes_\d{8}_all\.csv$/);
  expect(screen.getByRole("button", { name: "Export CSV" })).toBeEnabled();
  const q = (invoke.mock.calls.find(([cmd]) => cmd === "data_export_csv")![1] as { q: DataQuery }).q;
  expect(q).toMatchObject({ tab: "minutes", sort: ["minute", "desc"] });
  expect(q).not.toHaveProperty("offset");
  expect(q).not.toHaveProperty("limit");
});

test("a failed export is told", async () => {
  const invoke = await show();
  invoke.mockRejectedValue("the disk is full");
  fireEvent.click(screen.getByRole("button", { name: "Export CSV" }));
  await waitFor(() => expect(toasts()).toEqual([["the disk is full", "bad"]]));
});

test("the column picker hides a column and keeps the choice per tab", async () => {
  await show();
  fireEvent.click(screen.getByRole("button", { name: "Columns 8 of 8" }));
  const menu = screen.getByRole("menu");
  expect(within(menu).getByLabelText("Minute")).toBeDisabled();
  fireEvent.click(within(menu).getByLabelText("Mass (t)"));
  expect(screen.getByRole("button", { name: "Columns 7 of 8" })).toBeInTheDocument();
  expect(titles()).not.toContain("Mass (t)");
  expect(JSON.parse(localStorage.getItem("data.columns.v1")!).minutes).toEqual([
    "minute", "vol_m3", "speed_mms", "live_s", "centre_mm", "wander_mm", "warn_s",
  ]);
  fireEvent.click(screen.getByRole("tab", { name: "Hours" }));
  expect(await screen.findByRole("button", { name: "Columns 8 of 8" })).toBeInTheDocument();
});

test("a kept choice loses the columns there are none of", async () => {
  localStorage.setItem("data.columns.v1", JSON.stringify({ minutes: ["vol_m3", "gone"], junk: 3 }));
  await show();
  expect(titles()).toEqual(["Minute", "Volume (L)"]);
});

test("the units menu changes the settings, and the headers follow", async () => {
  const invoke = await show();
  fireEvent.click(screen.getByRole("button", { name: /^Units/ }));
  expect(screen.getByRole("menuitemcheckbox", { name: "mm" })).toBeChecked();
  fireEvent.click(screen.getByRole("menuitemcheckbox", { name: "m" }));
  expect(invoke).toHaveBeenCalledWith("settings_set", { patch: { units: "m" } });
  await waitFor(() => expect(titles()).toContain("Volume (m³)"));
  fireEvent.click(screen.getByRole("button", { name: /^Units/ }));
  fireEvent.click(screen.getByRole("menuitemcheckbox", { name: "per min" }));
  await waitFor(() => expect(titles()).toContain("Belt speed (m/min)"));
  await act(async () => {
    await backend().invoke("settings_set", { patch: { units: "mm", time_base: "h" } });
  });
});

test("a custom range is asked for as typed", async () => {
  const invoke = await show();
  fireEvent.click(screen.getByRole("button", { name: "Custom" }));
  fireEvent.change(screen.getByLabelText("From"), { target: { value: "2020-01-01T08:00" } });
  fireEvent.change(screen.getByLabelText("To"), { target: { value: "2020-01-02T09:30" } });
  await screen.findByText("No rows");
  const calls = invoke.mock.calls.filter(([cmd]) => cmd === "data_count");
  expect(calls[calls.length - 1][1]).toMatchObject({
    q: { from: "2020-01-01T08:00:00", to: "2020-01-02T09:30:00" },
  });
});

test("the tabs are chosen with the arrows too", async () => {
  await show();
  const tab = screen.getByRole("tab", { name: "Minutes" });
  expect(tab).toHaveAttribute("aria-selected", "true");
  fireEvent.keyDown(tab, { key: "ArrowRight" });
  expect(useApp.getState().dataTab).toBe("hours");
  expect(screen.getByRole("tab", { name: "Hours" })).toHaveFocus();
  await waitFor(() => expect(titles()[0]).toBe("Hour"));
});
