//! Errors the engine reports. Every error says what went wrong in words a model author can act on,
//! and where (element name, and the character range inside its formula when known).

use serde::Serialize;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum ErrorCode {
    /// The request itself is malformed (bad JSON, unknown operation).
    BadRequest,
    /// The model does not compile: syntax, types, unknown names, cycles.
    InvalidModel,
    /// Input data does not match the model's declared inputs.
    InvalidInput,
    /// A formula failed while running (division by zero, currency mismatch, ERROR()).
    Evaluation,
    /// A check in the model did not hold.
    CheckFailed,
    /// A limit was hit: step budget, list size, number size.
    Limit,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct EngineError {
    pub code: ErrorCode,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub element: Option<String>,
    /// Character offsets [start, end) inside the element's formula.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub span: Option<[usize; 2]>,
    /// Zero-based item index when the error happened inside a collection value.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub item: Option<usize>,
}

impl EngineError {
    fn new(code: ErrorCode, message: impl Into<String>) -> Self {
        Self { code, message: message.into(), element: None, span: None, item: None }
    }
    pub fn bad_request(m: impl Into<String>) -> Self {
        Self::new(ErrorCode::BadRequest, m)
    }
    pub fn model(m: impl Into<String>) -> Self {
        Self::new(ErrorCode::InvalidModel, m)
    }
    pub fn input(m: impl Into<String>) -> Self {
        Self::new(ErrorCode::InvalidInput, m)
    }
    pub fn eval(m: impl Into<String>) -> Self {
        Self::new(ErrorCode::Evaluation, m)
    }
    pub fn check(m: impl Into<String>) -> Self {
        Self::new(ErrorCode::CheckFailed, m)
    }
    pub fn limit(m: impl Into<String>) -> Self {
        Self::new(ErrorCode::Limit, m)
    }
    pub fn at_span(mut self, span: [usize; 2]) -> Self {
        if self.span.is_none() {
            self.span = Some(span);
        }
        self
    }
    pub fn in_element(mut self, element: &str) -> Self {
        if self.element.is_none() {
            self.element = Some(element.to_string());
        }
        self
    }
    pub fn at_item(mut self, item: usize) -> Self {
        if self.item.is_none() {
            self.item = Some(item);
        }
        self
    }
}

impl std::fmt::Display for EngineError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match &self.element {
            Some(e) => write!(f, "{e}: {}", self.message),
            None => write!(f, "{}", self.message),
        }
    }
}
