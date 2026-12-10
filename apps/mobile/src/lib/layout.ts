import { useWindowDimensions } from "react-native";

/** Width from which the notes list sits beside the open note (tablets, foldables, landscape). */
export const SPLIT_MIN_WIDTH = 768;
/** The list's width in the split view. */
export const SPLIT_LIST_WIDTH = 340;

/** True on a screen wide enough for the split view; follows rotation and window resizing. */
export function useSplitView(): boolean {
  return useWindowDimensions().width >= SPLIT_MIN_WIDTH;
}
