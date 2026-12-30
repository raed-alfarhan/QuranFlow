/**
 * Lets Whisper's encoder take a short phrase instead of always 30 s.
 *
 * The exported encoder works out every shape from its input except one: the table of position
 * embeddings, a constant of 1500 rows (30 s, one per 20 ms) added to the audio's 1500 positions. Here
 * that addition is given only the table's first rows, as many as the audio has positions, and the
 * input's time length is made free. A 3 s phrase then costs the encoder about a tenth of 30 s. Done on
 * the model file's bytes (ONNX protobuf) before ONNX Runtime opens it; nothing else in the model changes.
 *
 * The protobuf is walked by hand, only as deep as needed (model → graph → its nodes, inputs and
 * outputs), every other field copied through byte for byte, so no ONNX schema is needed.
 */

// --- protobuf wire format: just enough to read and write messages -------------------------------
type Field = { no: number; wire: number; start: number; end: number; data: Uint8Array; varint?: bigint };

function readVarint(b: Uint8Array, at: number): [bigint, number] {
  let v = 0n, shift = 0n;
  for (;;) {
    const x = b[at++];
    v |= BigInt(x & 0x7f) << shift;
    if (x < 0x80) return [v, at];
    shift += 7n;
  }
}

function fields(b: Uint8Array): Field[] {
  const out: Field[] = [];
  let at = 0;
  while (at < b.length) {
    const start = at;
    const [key, a] = readVarint(b, at);
    at = a;
    const no = Number(key >> 3n), wire = Number(key & 7n);
    if (wire === 0) { const [v, a2] = readVarint(b, at); out.push({ no, wire, start, end: a2, data: b.subarray(at, a2), varint: v }); at = a2; }
    else if (wire === 1) { out.push({ no, wire, start, end: at + 8, data: b.subarray(at, at + 8) }); at += 8; }
    else if (wire === 5) { out.push({ no, wire, start, end: at + 4, data: b.subarray(at, at + 4) }); at += 4; }
    else if (wire === 2) { const [len, a2] = readVarint(b, at); const e = a2 + Number(len); out.push({ no, wire, start, end: e, data: b.subarray(a2, e) }); at = e; }
    else throw new Error('protobuf: unsupported wire type ' + wire);
  }
  return out;
}

function varint(v: number | bigint): number[] {
  let x = BigInt(v);
  const out: number[] = [];
  while (x >= 0x80n) { out.push(Number(x & 0x7fn) | 0x80); x >>= 7n; }
  out.push(Number(x));
  return out;
}

const enc = new TextEncoder();
const dec = new TextDecoder();
const concat = (parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};
const bytesField = (no: number, data: Uint8Array) => concat([Uint8Array.from([...varint((no << 3) | 2), ...varint(data.length)]), data]);
const strField = (no: number, s: string) => bytesField(no, enc.encode(s));
const intField = (no: number, v: number) => Uint8Array.from([...varint(no << 3), ...varint(v)]);
const raw = (f: Field, b: Uint8Array) => b.subarray(f.start, f.end);
const str = (f: Field) => dec.decode(f.data);

// --- ONNX field numbers (onnx.proto) ------------------------------------------------------------
const MODEL_GRAPH = 7;
const GRAPH_NODE = 1, GRAPH_INITIALIZER = 5, GRAPH_INPUT = 11, GRAPH_OUTPUT = 12;
const NODE_INPUT = 1, NODE_OUTPUT = 2, NODE_NAME = 3, NODE_OP = 4, NODE_ATTR = 5;
const ATTR_NAME = 1, ATTR_I = 3, ATTR_T = 5, ATTR_TYPE = 20; // AttributeProto
const ATTR_INT = 2, ATTR_TENSOR = 4;
const TENSOR_DIMS = 1, TENSOR_TYPE = 2, TENSOR_NAME = 8, TENSOR_RAW = 9; // TensorProto
const INT64 = 7;
const VI_TYPE = 2, TYPE_TENSOR = 1, TT_SHAPE = 2, SHAPE_DIM = 1, DIM_VALUE = 1, DIM_PARAM = 2;

const attrInt = (name: string, v: number) => bytesField(NODE_ATTR, concat([strField(ATTR_NAME, name), intField(ATTR_I, v), intField(ATTR_TYPE, ATTR_INT)]));
const int64Tensor = (values: number[]) => {
  const data = new Uint8Array(new BigInt64Array(values.map(BigInt)).buffer);
  return concat([intField(TENSOR_DIMS, values.length), intField(TENSOR_TYPE, INT64), bytesField(TENSOR_RAW, data)]);
};
const node = (op: string, name: string, inputs: string[], outputs: string[], attrs: Uint8Array[] = []) =>
  bytesField(GRAPH_NODE, concat([...inputs.map((s) => strField(NODE_INPUT, s)), ...outputs.map((s) => strField(NODE_OUTPUT, s)), strField(NODE_NAME, name), strField(NODE_OP, op), ...attrs]));
const constant = (name: string, values: number[]) =>
  node('Constant', name, [], [name], [bytesField(NODE_ATTR, concat([strField(ATTR_NAME, 'value'), bytesField(ATTR_T, int64Tensor(values)), intField(ATTR_TYPE, ATTR_TENSOR)]))]);

/** A value's shape with dimension `at` made free (named `param`). */
function freeDim(vi: Uint8Array, at: number, param: string): Uint8Array {
  const rebuild = (b: Uint8Array, path: number[], leaf: (dims: Field[], b: Uint8Array) => Uint8Array[]): Uint8Array => {
    const fs = fields(b);
    if (!path.length) return concat(leaf(fs, b));
    return concat(fs.map((f) => (f.no === path[0] && f.wire === 2 ? bytesField(f.no, rebuild(f.data, path.slice(1), leaf)) : raw(f, b))));
  };
  return rebuild(vi, [VI_TYPE, TYPE_TENSOR, TT_SHAPE], (fs, b) => {
    let i = -1;
    return fs.map((f) => {
      if (f.no !== SHAPE_DIM) return raw(f, b);
      i++;
      return i === at ? bytesField(SHAPE_DIM, strField(DIM_PARAM, param)) : raw(f, b);
    });
  });
}

/** The dimensions of a graph input or output (numbers; free ones as -1). */
function dimsOf(vi: Uint8Array): number[] {
  const tt = fields(vi).find((f) => f.no === VI_TYPE);
  const t = tt && fields(tt.data).find((f) => f.no === TYPE_TENSOR);
  const shape = t && fields(t.data).find((f) => f.no === TT_SHAPE);
  if (!shape) return [];
  return fields(shape.data).filter((f) => f.no === SHAPE_DIM).map((d) => {
    const v = fields(d.data).find((x) => x.no === DIM_VALUE);
    return v ? Number(v.varint) : -1;
  });
}

/** Whether these model bytes are an encoder this module has already opened up (or needs none). */
export function isPatched(model: Uint8Array): boolean {
  const g = fields(model).find((f) => f.no === MODEL_GRAPH);
  const input = g && fields(g.data).find((f) => f.no === GRAPH_INPUT);
  return !!input && dimsOf(input.data)[2] === -1;
}

/**
 * The encoder model with a free time length (see the top of this file). Throws when the model is not
 * shaped as expected, so the caller can keep the original.
 */
export function patchEncoder(model: Uint8Array): Uint8Array {
  const top = fields(model);
  const gField = top.find((f) => f.no === MODEL_GRAPH);
  if (!gField) throw new Error('encoder patch: no graph');
  const gb = gField.data;
  const gfs = fields(gb);

  // the position table: a 2-D initializer whose rows are the output's positions
  const output = gfs.find((f) => f.no === GRAPH_OUTPUT);
  const input = gfs.find((f) => f.no === GRAPH_INPUT);
  if (!output || !input) throw new Error('encoder patch: no input/output');
  const [, positions, width] = dimsOf(output.data);
  const frames = dimsOf(input.data)[2];
  if (!(positions > 0) || frames !== positions * 2) throw new Error('encoder patch: unexpected shapes');
  let table = '';
  for (const f of gfs) {
    if (f.no !== GRAPH_INITIALIZER) continue;
    const tf = fields(f.data);
    const dims = tf.filter((x) => x.no === TENSOR_DIMS).map((x) => Number(x.varint));
    if (dims.length === 2 && dims[0] === positions && dims[1] === width) table = str(tf.find((x) => x.no === TENSOR_NAME)!);
  }
  if (!table) throw new Error('encoder patch: no position table');

  // the node adding it to the audio
  let added = '';
  let addAt = -1;
  const nodes = gfs.filter((f) => f.no === GRAPH_NODE);
  nodes.forEach((n, i) => {
    const nf = fields(n.data);
    const ins = nf.filter((x) => x.no === NODE_INPUT).map(str);
    if (str(nf.find((x) => x.no === NODE_OP)!) === 'Add' && ins.includes(table)) { addAt = i; added = ins.find((x) => x !== table) ?? ''; }
  });
  if (addAt < 0 || !added) throw new Error('encoder patch: position addition not found');

  // positions = shape(audio)[1]; table[0:positions]
  const P = 'sanad_pos';
  const extra = [
    node('Shape', `${P}_shape`, [added], [`${P}_len`], [attrInt('start', 1), attrInt('end', 2)]),
    constant(`${P}_zero`, [0]),
    node('Slice', `${P}_slice`, [table, `${P}_zero`, `${P}_len`, `${P}_zero`], [`${P}_table`]),
  ];

  let n = -1;
  const graph = concat(gfs.flatMap((f) => {
    if (f.no === GRAPH_INPUT) return [bytesField(f.no, freeDim(f.data, 2, 'frames'))];
    if (f.no === GRAPH_OUTPUT) return [bytesField(f.no, freeDim(f.data, 1, 'positions'))];
    if (f.no !== GRAPH_NODE) return [raw(f, gb)];
    n++;
    if (n !== addAt) return [raw(f, gb)];
    // the addition, now of the sliced table; the new nodes go just before it
    const nb = f.data;
    const body = concat(fields(nb).map((x) => (x.no === NODE_INPUT && str(x) === table ? strField(NODE_INPUT, `${P}_table`) : raw(x, nb))));
    return [...extra, bytesField(GRAPH_NODE, body)];
  }));
  // the shapes recorded inside the graph for its intermediate values are free too, else ONNX Runtime
  // warns on every run that the output is not the 1500 positions it was told
  const free = resizeDims(resizeDims(graph, positions, 'positions'), frames, 'frames');
  return concat(top.map((f) => (f.no === MODEL_GRAPH ? bytesField(MODEL_GRAPH, free) : raw(f, model))));
}

// --- decoder: only the tokens Quran text is written with ----------------------------------------
const GRAPH_VALUE_INFO = 13;
const ATTR_G = 6, ATTR_GRAPHS = 11;

/** Every value shape in a graph and its subgraphs with dimension `from` set to `to`. */
function resizeDims(graph: Uint8Array, from: number, to: number | string): Uint8Array {
  const dim = (b: Uint8Array) => {
    const fs = fields(b);
    return concat(fs.map((f) => (f.no === DIM_VALUE && Number(f.varint) === from ? (typeof to === 'number' ? intField(DIM_VALUE, to) : strField(DIM_PARAM, to)) : raw(f, b))));
  };
  const path = (b: Uint8Array, nos: number[], leaf: (b: Uint8Array) => Uint8Array): Uint8Array => {
    if (!nos.length) return leaf(b);
    return concat(fields(b).map((f) => (f.no === nos[0] && f.wire === 2 ? bytesField(f.no, path(f.data, nos.slice(1), leaf)) : raw(f, b))));
  };
  const valueInfo = (vi: Uint8Array) => path(vi, [VI_TYPE, TYPE_TENSOR, TT_SHAPE, SHAPE_DIM], dim);
  const attr = (a: Uint8Array) => concat(fields(a).map((f) => (f.no === ATTR_G || f.no === ATTR_GRAPHS ? bytesField(f.no, resizeDims(f.data, from, to)) : raw(f, a))));
  const nodeOf = (n: Uint8Array) => concat(fields(n).map((f) => (f.no === NODE_ATTR ? bytesField(f.no, attr(f.data)) : raw(f, n))));
  return concat(fields(graph).map((f) => {
    if (f.no === GRAPH_INPUT || f.no === GRAPH_OUTPUT || f.no === GRAPH_VALUE_INFO) return bytesField(f.no, valueInfo(f.data));
    if (f.no === GRAPH_NODE) return bytesField(f.no, nodeOf(f.data));
    return raw(f, graph);
  }));
}

/**
 * The token ids of Whisper's vocabulary that hold nothing but Arabic letters and marks (U+0600–U+06FF,
 * whole or split across tokens, as byte-level BPE does) and spaces: everything a Quran reading is
 * written with. `vocab` maps each token's byte-level string to its id.
 */
export function arabicTokens(vocab: Map<string, number> | Record<string, number>, below: number): number[] {
  const bs: number[] = [];
  for (let b = 33; b <= 126; b++) bs.push(b);
  for (let b = 161; b <= 172; b++) bs.push(b);
  for (let b = 174; b <= 255; b++) bs.push(b);
  const cs = [...bs];
  let n = 0;
  for (let b = 0; b < 256; b++) if (!bs.includes(b)) { bs.push(b); cs.push(256 + n++); }
  const byteOf = new Map(cs.map((c, i) => [String.fromCodePoint(c), bs[i]]));
  const arabic = (s: string) => {
    let has = false;
    for (const ch of s) {
      const x = byteOf.get(ch);
      if (x === undefined) return false;
      if (x === 0x20) continue;
      if ((x >= 0xd8 && x <= 0xdb) || (x >= 0x80 && x <= 0xbf)) { has = true; continue; }
      return false;
    }
    return has;
  };
  const entries = vocab instanceof Map ? [...vocab.entries()] : Object.entries(vocab);
  return entries.filter(([s, id]) => id < below && arabic(s)).map(([, id]) => id).sort((a, b) => a - b);
}

/**
 * The decoder with its output layer cut to the given tokens (in that order: logit k is token ids[k]).
 * Whisper scores all 51 865 tokens of every language at each step, about half the decoder's work;
 * a Quran reading only ever uses a few hundred. The layer's weights are a quantised matrix
 * [width, vocabulary] with one scale and zero point, so keeping some of its columns changes nothing
 * else. Throws when the model is not shaped as expected.
 */
export function restrictVocab(model: Uint8Array, ids: number[]): Uint8Array {
  const top = fields(model);
  const gField = top.find((f) => f.no === MODEL_GRAPH);
  if (!gField) throw new Error('vocab patch: no graph');
  const gb = gField.data;
  const gfs = fields(gb);
  const logits = gfs.find((f) => f.no === GRAPH_OUTPUT);
  const V = logits ? dimsOf(logits.data)[2] : -1;
  if (!(V > 0) || ids.some((i) => i < 0 || i >= V)) throw new Error('vocab patch: unexpected output');
  const K = ids.length;
  let found = 0;
  const graph = concat(gfs.map((f) => {
    if (f.no !== GRAPH_INITIALIZER) return raw(f, gb);
    const tf = fields(f.data);
    const dims = tf.filter((x) => x.no === TENSOR_DIMS).map((x) => Number(x.varint));
    const rawData = tf.find((x) => x.no === TENSOR_RAW);
    if (dims.length !== 2 || dims[1] !== V || !rawData || rawData.data.length !== dims[0] * V) return raw(f, gb);
    found++;
    const W = dims[0];
    const src = rawData.data;
    const out = new Uint8Array(W * K);
    for (let r = 0; r < W; r++) {
      const o = r * V;
      for (let k = 0; k < K; k++) out[r * K + k] = src[o + ids[k]];
    }
    let d = 0;
    const body = concat(tf.map((x) => {
      if (x.no === TENSOR_DIMS) return intField(TENSOR_DIMS, d++ === 1 ? K : dims[0]);
      if (x.no === TENSOR_RAW) return bytesField(TENSOR_RAW, out);
      return raw(x, f.data);
    }));
    return bytesField(GRAPH_INITIALIZER, body);
  }));
  if (found !== 1) throw new Error('vocab patch: output layer not found');
  return concat(top.map((f) => (f.no === MODEL_GRAPH ? bytesField(MODEL_GRAPH, resizeDims(graph, V, K)) : raw(f, model))));
}
