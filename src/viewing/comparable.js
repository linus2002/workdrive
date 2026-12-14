// Kept apart from CompareDialog (loaded on demand) so the version list can ask without loading the dialog.
import { getFileType } from '../utils/fileTypes';

/** Whether a file type has a meaningful comparison view. */
export const comparable = (item) => ['text', 'document', 'pdf', 'spreadsheet', 'presentation', 'image'].includes(getFileType(item?.ext).category);
