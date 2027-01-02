import {
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useMemo,
  useState,
} from "react";
import { capturePointer, releasePointer } from "../lib/touch";
import type { HeaderCellRefs, TableColumn } from "./types";
