using System;
namespace Demo
{
    // public void Commented() { }
    public sealed class Widget : Base
    {
        public Widget(int x) : base(x)
        {
        }

        public static async Task<int> LoadAsync(string id)
        {
            if (id == null)
            {
            }
            foreach (var a in b)
            {
            }
            var s = "public void InString() { }";
            return await Foo(id);
        }

        public int Size => 3;
        private int Twice(int x) => x * 2;
    }

    public interface IShape
    {
        double Area();
    }

    public enum Color { Red }
    public record Person(string Name);
}
