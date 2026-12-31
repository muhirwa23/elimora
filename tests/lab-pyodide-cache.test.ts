// Python for the code lab is kept on the phone (13 MB). When it is updated, the files kept for older versions go.
import { describe, expect, it, vi } from "vitest";
import { dropOldPythonCaches } from "../src/components/study/labs/runCode";

describe("old Python files are deleted", () => {
  it("deletes Pyodide stores of other versions and keeps this one and anything else", async () => {
    const names = ["algojua-pyodide-314.0.8", "algojua-pyodide-0.27.0", "pyodide-0.26.4", "algojua-pages", "next-data"];
    const store = { keys: vi.fn(async () => names), delete: vi.fn(async (name: string) => name.length > 0) };
    const dropped = await dropOldPythonCaches(store, "algojua-pyodide-314.0.8");
    expect(dropped).toEqual(["algojua-pyodide-0.27.0", "pyodide-0.26.4"]);
    expect(store.delete.mock.calls.map((c) => c[0])).toEqual(["algojua-pyodide-0.27.0", "pyodide-0.26.4"]);
  });
  it("does nothing where storage is blocked or missing", async () => {
    expect(await dropOldPythonCaches(null)).toEqual([]);
    expect(await dropOldPythonCaches({ keys: async () => Promise.reject(new Error("blocked")), delete: async () => true })).toEqual([]);
  });
});
