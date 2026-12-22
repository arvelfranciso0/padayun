import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';
import * as ImagePicker from 'expo-image-picker';
import { Platform } from 'react-native';

import type { FileSource } from '@/data/materials';

import type { PickerAsset } from './picked-files-types';

const PDF = 'application/pdf';
const PPTX = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';

/** By extension, for pickers that send no type or a generic one. The server sniffs the real one anyway. */
const BY_EXTENSION: Record<string, string> = {
  pdf: PDF,
  pptx: PPTX,
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  heic: 'image/heic',
  heif: 'image/heif',
};

function typeOf(name: string, given: string | null | undefined): string {
  if (given && given !== 'application/octet-stream') return given.toLowerCase();
  const ext = name.split('.').pop()?.toLowerCase() ?? '';
  return BY_EXTENSION[ext] ?? 'application/octet-stream';
}

/** The size a picker reported, or the file's own (pickers don't always say). */
function sizeOf(uri: string, reported: number | null | undefined, file?: Blob): number {
  if (typeof reported === 'number' && reported > 0) return reported;
  if (file) return file.size;
  return Platform.OS === 'web' ? 0 : new File(uri).size;
}

/** "Photo 22 Dec 21.04.jpg": camera shots come without a name. */
function photoName(when = new Date()): string {
  const day = when.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  const time = `${String(when.getHours()).padStart(2, '0')}.${String(when.getMinutes()).padStart(2, '0')}`;
  return `Photo ${day} ${time}.jpg`;
}

async function documents(types: string[]): Promise<PickerAsset[]> {
  const result = await DocumentPicker.getDocumentAsync({ type: types, multiple: true, copyToCacheDirectory: true });
  if (result.canceled) return [];
  return result.assets.map((asset) => ({
    uri: asset.uri,
    name: asset.name,
    mimeType: typeOf(asset.name, asset.mimeType),
    size: sizeOf(asset.uri, asset.size, asset.file),
    ...(asset.file && { file: asset.file }),
  }));
}

function images(result: ImagePicker.ImagePickerResult): PickerAsset[] {
  if (result.canceled) return [];
  return result.assets.map((asset) => {
    const name = asset.fileName ?? photoName();
    return {
      uri: asset.uri,
      name,
      mimeType: typeOf(name, asset.mimeType),
      size: sizeOf(asset.uri, asset.fileSize, asset.file),
      ...(asset.file && { file: asset.file }),
    };
  });
}

/** Asked for once, before the first camera shot. */
export class CameraDenied extends Error {
  constructor() {
    super('Padayon needs the camera to scan your notes. Allow it in Settings, or pick a photo instead.');
    this.name = 'CameraDenied';
  }
}

/**
 * Opens the picker for a source and returns what the student chose, or an
 * empty list if they backed out. Nothing is uploaded here: see picked-files.
 */
export async function pickFor(source: FileSource): Promise<PickerAsset[]> {
  switch (source) {
    case 'pdf':
      return documents([PDF]);
    case 'slides':
      return documents([PPTX, PDF]);
    case 'photo':
      return images(
        await ImagePicker.launchImageLibraryAsync({
          mediaTypes: 'images',
          allowsMultipleSelection: true,
          // iOS hands HEIC over as JPEG, the format the analysis can read.
          preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible,
          quality: 0.8,
        }),
      );
    case 'scan_notes': {
      if (Platform.OS !== 'web') {
        const permission = await ImagePicker.requestCameraPermissionsAsync();
        if (!permission.granted) throw new CameraDenied();
      }
      return images(await ImagePicker.launchCameraAsync({ mediaTypes: 'images', quality: 0.8 }));
    }
  }
}
