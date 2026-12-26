/// <reference lib="webworker" />

import { solveRecipe, type SolveOptions, type RecipeResult } from '../lib/optimizer/solveRecipe';
import { solveBatch, type BatchLook } from '../lib/optimizer/solveBatch';
import { solveMesh, type MeshSolveRequest } from '../lib/mesh/solveMesh';
import type { BatchSolveRequest, BatchSolveResult } from '../lib/image/contract';
import type { MeshPlan } from '../lib/mesh/contract';

export type SolveSingleRequest = { type: 'solve'; id: number; opts: SolveOptions };
export type BatchSolveWorkerRequest = {
  type: 'solveBatch';
  id: number;
  request: BatchSolveRequest;
  look?: BatchLook;
};
export type SolveMeshWorkerRequest = { type: 'solveMesh'; id: number; request: MeshSolveRequest };

export type SolveRequest = SolveSingleRequest | BatchSolveWorkerRequest | SolveMeshWorkerRequest;

export type SolveMessage =
  | { type: 'result'; id: number; result: RecipeResult }
  | { type: 'error'; id: number; message: string }
  | { type: 'batchProgress'; id: number; fraction: number }
  | { type: 'batchResult'; id: number; result: BatchSolveResult }
  | { type: 'batchError'; id: number; message: string }
  | { type: 'meshResult'; id: number; result: MeshPlan }
  | { type: 'meshError'; id: number; message: string };

const post = (m: SolveMessage) => (self as unknown as Worker).postMessage(m);
const textOf = (err: unknown) => (err instanceof Error ? err.message : String(err));

self.onmessage = (e: MessageEvent<SolveRequest>) => {
  const msg = e.data;
  const { id } = msg;
  if (msg.type === 'solve') {
    try {
      post({ type: 'result', id, result: solveRecipe(msg.opts) });
    } catch (err) {
      post({ type: 'error', id, message: textOf(err) });
    }
  } else if (msg.type === 'solveBatch') {
    try {
      const result = solveBatch(msg.request, (fraction) => post({ type: 'batchProgress', id, fraction }), msg.look);
      post({ type: 'batchResult', id, result });
    } catch (err) {
      post({ type: 'batchError', id, message: textOf(err) });
    }
  } else {
    try {
      post({ type: 'meshResult', id, result: solveMesh(msg.request) });
    } catch (err) {
      post({ type: 'meshError', id, message: textOf(err) });
    }
  }
};
