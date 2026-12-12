import test from "node:test";
import assert from "node:assert/strict";
import { ctxWith } from "./support.js";
import { click } from "../../src/tools/input.js";
import { waitForChange } from "../../src/tools/wait.js";
import { resolvePoint } from "../../src/core/geometry.js";

function setup() {
  const { ctx, backend } = ctxWith();
  const screen_id = ctx.store.addBinding(backend.live).screen_id;
  return { ctx, backend, args: { screen_id, x: 10, y: 10, space: "desktop" } };
}

test("default input returns fresh state without a capture", async () => {
  const { ctx, backend, args } = setup();
  let captures = 0;
  backend.capture = async () => { captures++; throw Error(); };
  const { structuredContent: data } = await click.handler(ctx, args);
  assert.ok("screen_id" in data);
  assert.equal(captures, 0);
  assert.equal(data.input_screen_id, args.screen_id);
  assert.notEqual(data.screen_id, args.screen_id);
  assert.equal(ctx.store.require(data.screen_id as string).has_image, false);
});

test("preview uses one compact capture and returns an image binding", async () => {
  const { ctx, backend, args } = setup();
  const capture = backend.capture.bind(backend);
  const calls: unknown[] = [];
  backend.capture = async req => {
    calls.push(req);
    return { ...await capture(req), format: "jpeg" };
  };
  const target = { monitor: 0 };
  const result = await click.handler(ctx, { ...args, preview: { target } });
  assert.ok("screen_id" in result.structuredContent);
  assert.deepEqual(calls, [{ target, format: "jpeg", quality: 70, max_dimension: 1280, thumbprint_only: false }]);
  assert.equal(result.content[0].type, "image");
  assert.equal(ctx.store.require(result.structuredContent.screen_id as string).has_image, true);
  assert.equal(backend.inputCalls.length, 1);
});

test("preview failure preserves confirmation without replay", async () => {
  const { ctx, backend, args } = setup();
  backend.capture = async () => { throw Error("capture failed"); };
  const result = await click.handler(ctx, { ...args, preview: { target: "screen" } });
  assert.ok("screen_id" in result.structuredContent);
  assert.equal(result.structuredContent.status, "CONFIRMED");
  assert.equal((result.structuredContent.preview as { ok: boolean }).ok, false);
  assert.equal(backend.inputCalls.length, 1);
});

test("invalid preview rejected before injection", async () => {
  const { ctx, backend, args } = setup();
  await assert.rejects(click.handler(ctx, { ...args, preview: {} }), /INVALID_ARGUMENT/);
  assert.equal(backend.inputCalls.length, 0);
});

test("image mapping respects independent axis rounding and monitor gaps", () => {
  const { backend } = setup();
  const obs = { ...backend.live, has_image: true, origin: { x: 0, y: 0 },
    width: 100, height: 51, region: { x: 0, y: 0, w: 1000, h: 506 }, scale: 0.1 };
  assert.deepEqual(resolvePoint({ space: "image", x: 10, y: 50 }, obs), { x: 100, y: 496 });
  obs.monitors = [{ ...obs.monitors[0], w: 90 }];
  assert.throws(() => resolvePoint({ space: "image", x: 10, y: 50 }, obs), /INVALID_COORDINATE/);
});

test("settling binds the final sample and preserves the cropped baseline", async () => {
  const { ctx, backend } = setup();
  const capture = backend.capture.bind(backend);
  const region = { x: 0, y: 0, w: 200, h: 200 };
  const base = ctx.store.addBinding(backend.live, { region, thumbprint: Buffer.alloc(64) });
  let samples = 0;
  backend.capture = async req => ({ ...await capture(req), region, cursor: { x: ++samples, y: 0 } });
  const result = await waitForChange.handler(ctx, { screen_id: base.screen_id, poll_ms: 50, settle_ms: 200 });
  assert.ok("screen_id" in result.structuredContent);
  const post = ctx.store.require(result.structuredContent.screen_id as string);
  assert.equal(post.cursor?.x, 2);
  assert.deepEqual(post.region, region);
});
