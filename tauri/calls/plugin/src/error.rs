use serde::{ser::Serializer, Serialize};

pub type Result<T> = std::result::Result<T, Error>;

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("only an iPhone or an Android phone rings for calls")]
    UnsupportedPlatform,
    #[error("only Android has these settings for calls")]
    NotAndroid,
    #[error("only a Simulator build rings without Apple's push")]
    NotASimulator,
    #[error(transparent)]
    Io(#[from] std::io::Error),
    #[cfg(target_os = "android")]
    #[error(transparent)]
    Phone(#[from] tauri::plugin::mobile::PluginInvokeError),
}

impl Serialize for Error {
    fn serialize<S>(&self, serializer: S) -> std::result::Result<S::Ok, S::Error>
    where
        S: Serializer,
    {
        serializer.serialize_str(self.to_string().as_ref())
    }
}
