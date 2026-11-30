-- Migration: Add music_xml_url column to public.songs table for Supabase-hosted MusicXML scores
ALTER TABLE public.songs
  ADD COLUMN IF NOT EXISTS music_xml_url text;

COMMENT ON COLUMN public.songs.music_xml_url IS 'Supabase Storage reference or URL for the re-hosted MusicXML score.';
COMMENT ON COLUMN public.songs.sheet_music_pdf_url IS 'Supabase Storage reference or URL for the re-hosted sheet music PDF.';
