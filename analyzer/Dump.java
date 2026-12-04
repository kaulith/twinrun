import io.github.classgraph.ClassGraph;
import io.github.classgraph.ClassInfo;
import io.github.classgraph.ScanResult;
import java.util.Arrays;

/** Prints each class with its package and source file, then its supertypes and dependencies, as TSV. */
public class Dump {
    public static void main(String[] classDirectories) {
        try (ScanResult scan = new ClassGraph()
                .overrideClasspath(Arrays.asList(classDirectories))
                .ignoreClassVisibility()
                .enableInterClassDependencies()
                .scan()) {
            StringBuilder out = new StringBuilder();
            for (ClassInfo c : scan.getAllClasses()) {
                out.append(String.join("\t", "class", c.getName(), c.getPackageName(), String.valueOf(c.getSourceFile()))).append('\n');
                for (ClassInfo s : c.getSuperclasses()) out.append("super\t").append(c.getName()).append('\t').append(s.getName()).append('\n');
                for (ClassInfo i : c.getInterfaces()) out.append("super\t").append(c.getName()).append('\t').append(i.getName()).append('\n');
                for (ClassInfo d : c.getClassDependencies()) out.append("dep\t").append(c.getName()).append('\t').append(d.getName()).append('\n');
            }
            System.out.print(out);
        }
    }
}
