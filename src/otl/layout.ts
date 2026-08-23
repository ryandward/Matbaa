import { GdefTable } from './gdef';
import { GposTable } from './gpos';

export interface LayoutTables {
  gdef: GdefTable;
  gpos: GposTable;
}

export function parseLayout(bytes: ArrayBuffer): LayoutTables {
  return {
    gdef: GdefTable.parse(bytes),
    gpos: GposTable.parse(bytes),
  };
}
