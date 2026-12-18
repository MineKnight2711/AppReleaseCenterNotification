const { arfProgressMessage, normalizeArfProgress, normalizeRemoteCommand } = require("../src/relay_core");
const device = { id: "phone", desktopId: "mac", scopes: ["arf"] };
const batch = { action: "enqueue", batchId: "b", parallel: 2, mode: "production",
  previews: ["one","two"], confirmProduction: true };

function command(payload, owner = device) {
  return normalizeRemoteCommand({ type: "arf", targetDesktopId: "mac", payload }, owner, new Date().toISOString());
}

test("only the release grant for the issuing Mac can create a batch", () => {
  expect(command(batch)).toMatchObject({ lane: "control", payload: batch });
  expect(() => command(batch, { ...device, scopes: ["run"] })).toThrow();
  expect(() => command(batch, { ...device, desktopId: "different" })).toThrow();
  expect(() => normalizeRemoteCommand({ type: "shell", payload: { command: "whoami" } }, device)).toThrow();
});

test("accepts reviewed IDs only and requires explicit production confirmation", () => {
  for (const change of [
    { previews: ["../../tmp"] }, { previews: ["a","a"] }, { parallel: 3 },
    { mode: "other" }, { confirmProduction: false }, { action: "shell" },
  ]) expect(() => command({ ...batch, ...change })).toThrow();
  expect(command({ ...batch, path: "/tmp", args: ["--all"] }).payload).toEqual(batch);
});

test("keeps catalog, history, preview and retry typed", () => {
  for (const action of ["catalog","history"]) {
    expect(command({ action, path: "/tmp" }).payload).toEqual({ action });
  }
  expect(command({ action: "preview", appId: "x", platform: "ios" }).payload.platform).toBe("ios");
  expect(() => command({ action: "preview", appId: "x", platform: "all" })).toThrow();
  expect(() => command({ action: "retry", jobId: "x" })).toThrow();
});

test("Git is bound to reviewed files and operations on the paired host", () => {
  const req = { action: "gitApply", operation: "prSwitch", previewId: "git1", files: [0, 2], stash: true, confirmGit: true };
  expect(command({ ...req, branch: "untrusted", path: "/tmp", command: "ignored" }).payload).toEqual(req);
  for (const change of [{ operation: "reset" }, { confirmGit: false }, { files: [1, 1] }, { files: ["a"] }, { files: [250] }, { files: [-1] }, { previewId: "../x" }]) {
    expect(() => command({ ...req, ...change })).toThrow();
  }
  expect(() => command(req, { ...device, scopes: ["run"] })).toThrow();
  expect(command({ action: "gitInspect", appId: "x" }).payload).toEqual({ action: "gitInspect", appId: "x" });
});

test("TestFlight upload only is limited to explicitly selected test previews", () => {
  expect(command({ ...batch, mode: "test", uploadOnly: ["one"] }).payload.uploadOnly).toEqual(["one"]);
  expect(() => command({ ...batch, mode: "test", uploadOnly: ["other"] })).toThrow();
  expect(() => command({ ...batch, uploadOnly: ["one"] })).toThrow();
});

test("ARF progress is data-only and keeps a stable batch tag across steps", () => {
  const event = {
    deviceId: "phone", desktopId: "mac", batchId: "batch", revision: 42,
    status: "running", total: 2, finished: 1, title: "AMC Remote", detail: "Build AAB",
  };
  const { message } = arfProgressMessage(normalizeArfProgress(event), "token");
  expect(message.notification).toBeUndefined();
  expect(message.data).toMatchObject({ kind: "arfProgress", batchId: "batch", finished: "1" });
  expect(message.data).not.toHaveProperty("desktopId");
  expect(() => normalizeArfProgress({ ...event, finished: 3 })).toThrow();
  expect(() => normalizeArfProgress({ ...event, status: "done" })).toThrow();
  expect(() => normalizeArfProgress({ ...event, batchId: "../x" })).toThrow();
});

test("store queries and Apple submissions are typed and app-bound", () => {
  expect(command({ action: "storeStatus", appId: "a", platform: "ios", version: "1.2.3" }).payload.version).toBe("1.2.3");
  expect(() => command({ action: "storeStatus", appId: "a", platform: "android", version: "1.2.3" })).toThrow();
  expect(() => command({ action: "storeStatus", appId: "a", platform: "ios", version: "bad" })).toThrow();
  expect(() => command({ action: "appleSubmit", reviewId: "one" })).toThrow();
  expect(command({ action: "appleSubmit", reviewId: "one", confirmProduction: true, version: "9.9", buildId: "x" }).payload)
    .toEqual({ action: "appleSubmit", reviewId: "one", confirmProduction: true });
});
