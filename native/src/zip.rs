//! `src/bun/zip.ts` in Rust: the zip writer under the Word and Excel
//! exports and the reader under the .docx and .xlsx imports.
//!
//! The same files as the script writes: entries in order, names as UTF-8,
//! the same fixed timestamp, an entry stored when deflating would not make
//! it smaller. The compressed bytes themselves may differ (Bun's zlib is
//! Cloudflare's fork; this is zlib-rs at the same level 6), so the zip is
//! equal entry for entry, not byte for byte. Entries are compressed on
//! every core at once (a .docx's pictures, a workbook's sheets).

use crate::js::{self, Fallible};
use flate2::{Compress, Compression, Decompress, FlushCompress, FlushDecompress, Status};
use napi::bindgen_prelude::{Buffer, Uint8Array};
use napi_derive::napi;
use rayon::prelude::*;
use std::borrow::Cow;

const DOS_TIME: u16 = 0;
const DOS_DATE: u16 = ((2020 - 1980) << 9) | (1 << 5) | 1;

/// `deflateRawSync(raw)`: raw deflate at zlib's default level.
pub fn deflate_raw(raw: &[u8]) -> Vec<u8> {
    deflate_piece(raw, &[], true)
}

/// The size of the pieces a large entry is deflated in, each on its own core.
const PIECE: usize = 1 << 20;
/// How much of the text before a piece it may refer back to (deflate's whole window).
const WINDOW: usize = 32 * 1024;

/// Raw deflate of one piece of a longer text: primed with the text just
/// before it, and ending on a byte boundary (a sync flush) unless it is
/// the last, so the pieces one after another are one deflate stream, as
/// pigz makes them.
fn deflate_piece(raw: &[u8], before: &[u8], last: bool) -> Vec<u8> {
    let mut compress = Compress::new(Compression::new(6), false);
    if !before.is_empty() {
        compress.set_dictionary(before).expect("a dictionary is accepted before any input");
    }
    let flush = if last { FlushCompress::Finish } else { FlushCompress::Sync };
    let mut out = Vec::with_capacity(raw.len() / 2 + 64);
    loop {
        let before_in = compress.total_in() as usize;
        let status = compress.compress_vec(&raw[before_in..], &mut out, flush).expect("deflate cannot fail on memory input");
        let done = if last { status == Status::StreamEnd } else { compress.total_in() as usize == raw.len() && out.len() < out.capacity() };
        if done {
            return out;
        }
        out.reserve(out.capacity().max(1024));
    }
}

/// Raw deflate of a whole entry: a large one in pieces on every core.
fn deflate_entry(raw: &[u8]) -> Vec<u8> {
    if raw.len() <= 2 * PIECE {
        return deflate_raw(raw);
    }
    let count = raw.len().div_ceil(PIECE);
    let pieces: Vec<Vec<u8>> = (0..count)
        .into_par_iter()
        .map(|i| {
            let start = i * PIECE;
            let end = (start + PIECE).min(raw.len());
            deflate_piece(&raw[start..end], &raw[start.saturating_sub(WINDOW)..start], i + 1 == count)
        })
        .collect();
    pieces.concat()
}

/// Inflates raw (`zlib_header` false) or zlib-wrapped data. `partial` keeps
/// what came out before the input ran short (a stream cut off) instead
/// of failing; corrupt data fails either way.
pub fn inflate(data: &[u8], zlib_header: bool, partial: bool) -> Result<Vec<u8>, String> {
    let mut inflater = Decompress::new(zlib_header);
    let mut out: Vec<u8> = Vec::with_capacity(data.len().saturating_mul(3).clamp(64, 1 << 26));
    loop {
        if out.len() == out.capacity() {
            out.reserve(out.len().max(4096));
        }
        let (in0, out0) = (inflater.total_in() as usize, out.len());
        let status = inflater.decompress_vec(&data[in0..], &mut out, FlushDecompress::None).map_err(|e| e.to_string())?;
        if status == Status::StreamEnd {
            return Ok(out);
        }
        if inflater.total_in() as usize == in0 && out.len() == out0 {
            // Room to write and nothing moved: the input ended before the stream did.
            return if partial { Ok(out) } else { Err("unexpected end of file".into()) };
        }
    }
}

pub struct Packed {
    stored: bool,
    body: Vec<u8>,
    crc: u32,
    raw_len: usize,
}

fn pack(raw: &[u8]) -> Packed {
    let packed = deflate_entry(raw);
    // Pictures are already compressed: storing them saves making them larger.
    let stored = packed.len() >= raw.len();
    Packed { stored, body: if stored { raw.to_vec() } else { packed }, crc: crc32fast::hash(raw), raw_len: raw.len() }
}

/// `zip(entries)`: the archive's bytes.
pub fn zip_entries(names: &[&[u8]], datas: &[&[u8]]) -> Vec<u8> {
    let packed: Vec<Packed> = datas.par_iter().map(|raw| pack(raw)).collect();
    let total: usize = packed.iter().zip(names).map(|(p, n)| 30 + 46 + 2 * n.len() + p.body.len()).sum::<usize>() + 22;
    let mut out = Vec::with_capacity(total);
    let mut central = Vec::new();
    let mut offset = 0u32;
    let le16 = |v: &mut Vec<u8>, x: u16| v.extend_from_slice(&x.to_le_bytes());
    let le32 = |v: &mut Vec<u8>, x: u32| v.extend_from_slice(&x.to_le_bytes());
    for (name, entry) in names.iter().zip(&packed) {
        let method = if entry.stored { 0 } else { 8 };
        le32(&mut out, 0x04034b50);
        le16(&mut out, 20);
        le16(&mut out, 0x0800); // names are UTF-8
        le16(&mut out, method);
        le16(&mut out, DOS_TIME);
        le16(&mut out, DOS_DATE);
        le32(&mut out, entry.crc);
        le32(&mut out, entry.body.len() as u32);
        le32(&mut out, entry.raw_len as u32);
        le16(&mut out, name.len() as u16);
        le16(&mut out, 0);
        out.extend_from_slice(name);
        out.extend_from_slice(&entry.body);

        le32(&mut central, 0x02014b50);
        le16(&mut central, 20);
        le16(&mut central, 20);
        le16(&mut central, 0x0800);
        le16(&mut central, method);
        le16(&mut central, DOS_TIME);
        le16(&mut central, DOS_DATE);
        le32(&mut central, entry.crc);
        le32(&mut central, entry.body.len() as u32);
        le32(&mut central, entry.raw_len as u32);
        le16(&mut central, name.len() as u16);
        central.extend_from_slice(&[0u8; 12]); // extra, comment, disk, attributes
        le32(&mut central, offset);
        central.extend_from_slice(name);
        offset = offset.wrapping_add((30 + name.len() + entry.body.len()) as u32);
    }
    let central_size = central.len() as u32;
    out.extend_from_slice(&central);
    le32(&mut out, 0x06054b50);
    le32(&mut out, 0);
    le16(&mut out, names.len() as u16);
    le16(&mut out, names.len() as u16);
    le32(&mut out, central_size);
    le32(&mut out, offset);
    le16(&mut out, 0);
    out
}

/// One entry of a zip being read: its name and where its bytes are.
struct Listed<'a> {
    name: String,
    method: u16,
    body: &'a [u8],
}

fn u16_at(bytes: &[u8], at: usize) -> Fallible<u16> {
    bytes.get(at..at + 2).map(|b| u16::from_le_bytes([b[0], b[1]])).ok_or_else(|| "Offset is outside the bounds of the DataView".to_string())
}

fn u32_at(bytes: &[u8], at: usize) -> Fallible<u32> {
    bytes.get(at..at + 4).map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]])).ok_or_else(|| "Offset is outside the bounds of the DataView".to_string())
}

/// `unzip(bytes)`: every entry's name and bytes, in the order the script's
/// Map keeps them (a name seen again keeps its first place, its last bytes).
/// Stored and deflated entries; others are left out. No zip64, no encryption.
pub fn unzip(bytes: &[u8]) -> Fallible<Vec<(String, Cow<'_, [u8]>)>> {
    // The end-of-central-directory record is in the last 64 KiB.
    let mut end = None;
    if bytes.len() >= 22 {
        let low = bytes.len().saturating_sub(65_557);
        let mut i = bytes.len() - 22;
        loop {
            if u32_at(bytes, i)? == 0x06054b50 {
                end = Some(i);
                break;
            }
            if i == low {
                break;
            }
            i -= 1;
        }
    }
    let end = end.ok_or_else(|| "This is not a zip file.".to_string())?;
    let count = u16_at(bytes, end + 10)?;
    let mut at = u32_at(bytes, end + 16)? as usize;
    let mut listed: Vec<Listed> = Vec::with_capacity(count as usize);
    for _ in 0..count {
        if u32_at(bytes, at)? != 0x02014b50 {
            return Err("The zip's directory is damaged.".into());
        }
        let method = u16_at(bytes, at + 10)?;
        let packed = u32_at(bytes, at + 20)? as usize;
        let name_length = u16_at(bytes, at + 28)? as usize;
        let extra_length = u16_at(bytes, at + 30)? as usize;
        let comment_length = u16_at(bytes, at + 32)? as usize;
        let local = u32_at(bytes, at + 42)? as usize;
        let name_bytes = slice(bytes, at + 46, at + 46 + name_length);
        let name = js::decode_utf8(name_bytes);
        let local_name = u16_at(bytes, local + 26)? as usize;
        let local_extra = u16_at(bytes, local + 28)? as usize;
        let start = local + 30 + local_name + local_extra;
        let body = slice(bytes, start, start + packed);
        listed.push(Listed { name, method, body });
        at += 46 + name_length + extra_length + comment_length;
    }
    let inflated: Vec<Option<Fallible<Cow<[u8]>>>> = listed
        .par_iter()
        .map(|entry| match entry.method {
            0 => Some(Ok(Cow::Borrowed(entry.body))),
            8 => Some(inflate(entry.body, false, false).map(Cow::Owned)),
            _ => None,
        })
        .collect();
    let mut out: Vec<(String, Cow<[u8]>)> = Vec::with_capacity(listed.len());
    let mut places: rustc_hash::FxHashMap<String, usize> = Default::default();
    for (entry, data) in listed.into_iter().zip(inflated) {
        let Some(data) = data else { continue };
        let data = data?;
        match places.get(&entry.name) {
            Some(&place) => out[place].1 = data,
            None => {
                places.insert(entry.name.clone(), out.len());
                out.push((entry.name, data));
            }
        }
    }
    Ok(out)
}

/// `bytes.subarray(from, to)`: clamped to the bytes there are.
fn slice(bytes: &[u8], from: usize, to: usize) -> &[u8] {
    let from = from.min(bytes.len());
    &bytes[from..to.clamp(from, bytes.len())]
}

#[napi(object)]
pub struct ZipEntryOut {
    pub name: String,
    /// The inflated bytes of a deflated entry; none for a stored one, whose
    /// bytes are `bytes[start..end]` of the zip itself (no copy).
    pub data: Option<Buffer>,
    pub start: u32,
    pub end: u32,
}

/// The zip of these entries (names and bytes, strings already UTF-8).
#[napi(js_name = "zipPack")]
pub fn zip_pack(names: Vec<Uint8Array>, datas: Vec<Uint8Array>) -> napi::Result<Buffer> {
    if names.len() != datas.len() {
        return Err(napi::Error::from_reason("zipPack: names and datas differ in length"));
    }
    let names: Vec<&[u8]> = names.iter().map(|n| n.as_ref()).collect();
    let datas: Vec<&[u8]> = datas.iter().map(|d| d.as_ref()).collect();
    Ok(zip_entries(&names, &datas).into())
}

/// Every entry of a zip; throws as the script does on what is not one.
#[napi(js_name = "zipRead")]
pub fn zip_read(bytes: Uint8Array) -> napi::Result<Vec<ZipEntryOut>> {
    let base = bytes.as_ptr() as usize;
    let entries = unzip(&bytes).map_err(napi::Error::from_reason)?;
    Ok(entries
        .into_iter()
        .map(|(name, data)| match data {
            Cow::Borrowed(slice) => {
                let start = (slice.as_ptr() as usize - base) as u32;
                ZipEntryOut { name, data: None, start, end: start + slice.len() as u32 }
            }
            Cow::Owned(vec) => ZipEntryOut { name, data: Some(vec.into()), start: 0, end: 0 },
        })
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_large_entry_deflated_in_pieces_is_one_stream() {
        let mut text = Vec::new();
        let mut seed = 7u32;
        while text.len() < 5 * PIECE + 12345 {
            seed ^= seed << 13;
            seed ^= seed >> 17;
            seed ^= seed << 5;
            text.extend_from_slice(format!("<row r=\"{}\"><c><v>{}</v></c></row>", text.len(), seed % 1000).as_bytes());
        }
        let packed = deflate_entry(&text);
        assert_eq!(inflate(&packed, false, false).unwrap(), text);
        // Primed with the text before each piece, it packs nearly as small as one stream.
        let whole = deflate_raw(&text);
        assert!(packed.len() < whole.len() + whole.len() / 50, "{} vs {}", packed.len(), whole.len());
        let zipped = zip_entries(&[b"big.xml"], &[&text]);
        assert_eq!(unzip(&zipped).unwrap()[0].1.as_ref(), text.as_slice());
    }

    #[test]
    fn round_trips_stored_and_deflated_entries() {
        let text = "hello ".repeat(1000);
        let noise: Vec<u8> = (0..5000u32).map(|i| (i.wrapping_mul(2654435761) >> 13) as u8).collect();
        let zipped = zip_entries(&[b"a.txt", "ünï/b.bin".as_bytes(), b"empty"], &[text.as_bytes(), &noise, b""]);
        let back = unzip(&zipped).unwrap();
        assert_eq!(back.len(), 3);
        assert_eq!(back[0].0, "a.txt");
        assert_eq!(&*back[0].1, text.as_bytes());
        assert_eq!(back[1].0, "ünï/b.bin");
        assert_eq!(&*back[1].1, &noise[..]);
        assert_eq!(&*back[2].1, b"");
        // The noise is stored (method 0), the text deflated (method 8).
        assert_eq!(u16::from_le_bytes([zipped[8], zipped[9]]), 8);
    }

    #[test]
    fn same_entries_give_same_bytes() {
        let a = zip_entries(&[b"x"], &[b"some text some text"]);
        let b = zip_entries(&[b"x"], &[b"some text some text"]);
        assert_eq!(a, b);
    }

    #[test]
    fn not_a_zip_and_damaged_zips_fail() {
        assert_eq!(unzip(b"").unwrap_err(), "This is not a zip file.");
        assert_eq!(unzip(&[0u8; 100]).unwrap_err(), "This is not a zip file.");
        let mut zipped = zip_entries(&[b"a"], &[b"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"]);
        let central = zipped.len() - 22 - 47;
        zipped[central] = 0;
        assert_eq!(unzip(&zipped).unwrap_err(), "The zip's directory is damaged.");
    }

    #[test]
    fn truncated_deflate_fails_or_gives_what_there_is() {
        let packed = deflate_raw(&b"abcdefgh".repeat(5000));
        assert!(inflate(&packed[..packed.len() / 2], false, false).is_err());
        let part = inflate(&packed[..packed.len() / 2], false, true).unwrap();
        assert!(!part.is_empty() && part.len() < 40000);
        assert!(inflate(&[0xff, 0xff, 0xff], false, false).is_err());
    }

    #[test]
    fn a_later_entry_with_the_same_name_wins_in_the_first_place() {
        let zipped = zip_entries(&[b"a", b"b", b"a"], &[b"1", b"2", b"3"]);
        let back = unzip(&zipped).unwrap();
        assert_eq!(back.iter().map(|(n, d)| (n.as_str(), d.to_vec())).collect::<Vec<_>>(), vec![("a", b"3".to_vec()), ("b", b"2".to_vec())]);
    }
}
