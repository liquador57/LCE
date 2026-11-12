#include <vector>
namespace ns {
class Widget : public Base {
 public:
  Widget(int x) : x_(x) {}
  ~Widget() {}
  int size() const { return x_; }
  virtual void run() override;
};

template <typename T>
T maxOf(T a, T b) {
  return a > b ? a : b;
}

int Widget::compute(int a) const {
  if (a) {
    return helper(a);
  }
  return 0;
}

struct Pair { int a; int b; };
}
/* int inComment() { */
