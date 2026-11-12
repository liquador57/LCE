package demo;
// public void commented() {}
public class Widget<T> extends Base implements Runnable {
    private int x;

    @Override
    public void run() {
        if (x > 0) {
        }
        Runnable r = new Runnable() {
            public void run() { }
        };
        String s = "void inString() {";
        synchronized (this) {
        }
    }

    public static <K, V> Map<K, V> build(K k,
                                        V v) throws IOException {
        return new HashMap<>();
    }

    @SuppressWarnings("x") protected Widget(int x) {
        this.x = x;
    }

    abstract void todo();
}

interface Shape { double area(); }
enum Color { RED }
