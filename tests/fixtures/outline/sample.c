// int commented(void) {
#include <stdio.h>

struct Point {
  int x;
};

typedef struct Node {
  int v;
} Node;

int add(int a, int b);

static int sub(int a, int b)
{
  if (a > b) {
    return a - b;
  }
  while (a) {
    a--;
  }
  return foo(a);
}

const char *name(void) {
  const char *s = "int instring(void) {";
  return s;
}

enum Color { RED, GREEN };

void multi(int a,
           int b) {
  for (int i = 0; i < a; i++) {
  }
  switch (a) {
  }
}
