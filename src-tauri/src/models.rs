use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Book {
    pub id: i64,
    pub title: String,
    pub author: String,
    pub cover_path: Option<String>,
    #[serde(default)]
    pub description: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Chapter {
    pub id: i64,
    pub book_id: i64,
    pub idx: i64,
    pub title: String,
    #[serde(default)]
    pub cover_path: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Page {
    pub id: i64,
    pub chapter_id: i64,
    pub idx: i64,
    pub title: String,
    pub text: String,
    pub audio_path: Option<String>,
    pub duration: f64,
    pub status: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Word {
    pub id: i64,
    pub page_id: i64,
    pub idx: i64,
    pub text: String,
    pub start: f64,
    pub end: f64,
    pub char_start: i64,
    pub char_end: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Progress {
    pub chapter_id: i64,
    pub page_id: i64,
    pub position: f64,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SearchHit {
    pub book_id: i64,
    pub chapter_id: i64,
    pub page_id: i64,
    pub book_title: String,
    pub chapter_title: String,
    pub page_title: String,
    pub snippet: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Character {
    pub id: i64,
    pub book_id: i64,
    pub idx: i64,
    pub name: String,
    pub role: String,
    pub description: String,
    pub age: String,
    pub appearance: String,
    pub voice: String,
    pub notes: String,
    #[serde(default)]
    pub portrait_path: Option<String>,
}
