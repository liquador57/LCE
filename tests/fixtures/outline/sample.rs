// fn commented() {}
pub struct Point {
    x: i32,
}
pub trait Shape {
    fn area(&self) -> f64;
}
impl Point {
    pub fn new() -> Self {
        let s = "fn instring() {";
        let c = '{';
        Point { x: 0 }
    }
    pub(crate) async fn load(&self) {}
}
impl<T: Into<String>> Shape for Wrapper<T> {
    fn area(&self) -> f64 { 0.0 }
}
pub const unsafe fn raw() {}
enum Kind { A }
fn lifetimes<'a>(x: &'a str) -> &'a str { x }
let r = r#"fn inRaw() {"#;
