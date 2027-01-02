"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AnimatedToast, ToastInput, UseAnimatedToastStackOptions } from "./types";

let idSeed = 0;

function createToast(input: ToastInput, defaultDuration: number): AnimatedToast {
  return {
    duration: defaultDuration,
    dismissible: true,
    ...input,
    id: input.id ?? `toast-${Date.now()}-${idSeed++}`,
    createdAt: Date.now(),
  };
}

type ToastTimer = {
  /** createdAt and duration: a change restarts the countdown. */
  signature: string;
  /** Time left when not running. */
  remaining: number;
  /** When it fires, while running. */
  deadline: number;
  timer: number | null;
};
