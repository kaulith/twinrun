import io.github.classgraph.*;
import java.util.*;

// S8: response bodies from Retrofit declarations and Gson fields, filled with seeded fakes by field name.
// java -cp classgraph.jar Models.java <classes dir>  ->  JSON list of {method, path, body} on stdout
public class Models {
    static final List<String> HTTP = List.of("GET", "POST", "PUT", "PATCH", "DELETE");
    static final String[] PEOPLE = {"Priya Nair", "Daniel Okafor", "Mei Lin", "Lucas Moreau", "Amara Singh"};
    static final String[] TEXT = {"Invoice copy missing from order 1042", "Refund not received after return",
        "Cannot sign in on the mobile app", "Delivery address change before dispatch", "Bulk discount for annual plan"};
    static ScanResult scan;
    static int seed;

    public static void main(String[] args) {
        scan = new ClassGraph().overrideClasspath(args[0]).enableAllInfo().ignoreClassVisibility().ignoreFieldVisibility().ignoreMethodVisibility().scan();
        StringBuilder out = new StringBuilder("[\n");
        for (ClassInfo api : scan.getAllInterfaces()) {
            for (MethodInfo method : api.getDeclaredMethodInfo()) {
                for (AnnotationInfo annotation : method.getAnnotationInfo()) {
                    String verb = annotation.getName().replace("retrofit2.http.", "");
                    if (!annotation.getName().startsWith("retrofit2.http.") || !HTTP.contains(verb)) continue;
                    seed = 0;
                    String body = value(returned(method), "", Map.of(), 0);
                    out.append(out.length() > 2 ? ",\n" : "").append("{\"method\":\"").append(verb).append("\",\"path\":")
                        .append(quote((String) annotation.getParameterValues().getValue("value")))
                        .append(",\"source\":").append(quote(api.getSimpleName() + "." + method.getName())).append(",\"body\":").append(body).append("}");
                }
            }
        }
        System.out.println(out.append("\n]"));
    }

    // A suspend function returns Object and takes Continuation<? super T> last.
    static TypeSignature returned(MethodInfo method) {
        MethodTypeSignature signature = method.getTypeSignatureOrTypeDescriptor();
        List<MethodParameterInfo> params = Arrays.asList(method.getParameterInfo());
        if (!params.isEmpty() && params.get(params.size() - 1).getTypeSignatureOrTypeDescriptor() instanceof ClassRefTypeSignature last
                && last.getFullyQualifiedClassName().equals("kotlin.coroutines.Continuation")) {
            return last.getTypeArguments().get(0).getTypeSignature();
        }
        return signature.getResultType();
    }

    static String value(TypeSignature type, String field, Map<String, TypeSignature> bound, int depth) {
        if (type instanceof TypeVariableSignature variable) return value(bound.get(variable.getName()), field, Map.of(), depth);
        if (type instanceof BaseTypeSignature base) return primitive(base.getTypeStr(), field);
        if (type instanceof ArrayTypeSignature array) return list(array.getElementTypeSignature(), field, bound, depth);
        if (!(type instanceof ClassRefTypeSignature ref)) return "null";
        String name = ref.getFullyQualifiedClassName();
        List<TypeArgument> typeArgs = ref.getTypeArguments();
        switch (name) {
            case "java.lang.String": return quote(text(field));
            case "java.lang.Integer", "java.lang.Long", "java.lang.Short": return primitive("int", field);
            case "java.lang.Double", "java.lang.Float", "java.lang.Number": return primitive("double", field);
            case "java.lang.Boolean": return "true";
            case "java.util.List", "java.util.Collection", "java.util.Set": return list(typeArgs.get(0).getTypeSignature(), field, bound, depth);
            case "java.util.Map", "com.google.gson.JsonObject", "com.google.gson.JsonElement", "java.lang.Object": return "{}";
            case "kotlin.Unit", "java.lang.Void": return "null";
        }
        ClassInfo model = scan.getClassInfo(name);
        if (model == null || depth > 4) return "null";
        Map<String, TypeSignature> bindings = new HashMap<>();
        ClassTypeSignature declared = model.getTypeSignature();
        if (declared != null) {
            for (int i = 0; i < declared.getTypeParameters().size() && i < typeArgs.size(); i++) {
                TypeSignature arg = typeArgs.get(i).getTypeSignature();
                bindings.put(declared.getTypeParameters().get(i).getName(), arg instanceof TypeVariableSignature v ? bound.get(v.getName()) : arg);
            }
        }
        StringBuilder object = new StringBuilder("{");
        for (FieldInfo f : model.getDeclaredFieldInfo()) {
            if (f.isStatic() || f.isTransient()) continue;
            AnnotationInfo serialized = f.getAnnotationInfo("com.google.gson.annotations.SerializedName");
            String key = serialized == null ? f.getName() : (String) serialized.getParameterValues().getValue("value");
            object.append(object.length() > 1 ? "," : "").append(quote(key)).append(":")
                .append(value(f.getTypeSignatureOrTypeDescriptor(), key, bindings, depth + 1));
        }
        return object.append("}").toString();
    }

    static String list(TypeSignature item, String field, Map<String, TypeSignature> bound, int depth) {
        StringBuilder items = new StringBuilder("[");
        for (int i = 0; i < 5; i++) items.append(i > 0 ? "," : "").append(value(item, field, bound, depth));
        return items.append("]").toString();
    }

    static String primitive(String type, String field) {
        int n = ++seed;
        if (type.equals("boolean")) return "true";
        if (field.startsWith("is_") || field.startsWith("has_")) return "1";
        if (type.equals("double") || type.equals("float")) return String.valueOf(3600.0 * (n % 7 + 1));
        return String.valueOf(n % 9 + 1);
    }

    static String text(String field) {
        int n = ++seed;
        String f = field.toLowerCase();
        if (f.contains("email") || f.equals("user") || f.equals("owner") || f.equals("sender") || f.equals("raised_by") || f.equals("commented_by") || f.equals("contact"))
            return PEOPLE[n % PEOPLE.length].toLowerCase().replace(' ', '.') + "@example.com";
        if (f.contains("date") || f.equals("creation") || f.equals("modified") || f.equals("timestamp") || f.endsWith("_on") || f.endsWith("_by"))
            return String.format("2026-11-%02d 10:%02d:00.000000", 20 + n % 8, n % 60);
        if (f.contains("time_zone") || f.equals("timezone")) return "UTC";
        if (f.endsWith("_url") || f.contains("image")) return "https://example.com/files/" + n + ".png";
        if (f.equals("status")) return new String[]{"Open", "Replied", "Resolved", "Closed"}[n % 4];
        if (f.equals("priority")) return new String[]{"Low", "Medium", "High", "Urgent"}[n % 4];
        if (f.endsWith("_name") || f.equals("full_name") || f.equals("author")) return PEOPLE[n % PEOPLE.length];
        if (f.equals("name") || f.equals("id")) return String.format("%04d", 1000 + n);
        return TEXT[n % TEXT.length];
    }

    static String quote(String s) {
        return "\"" + s.replace("\\", "\\\\").replace("\"", "\\\"") + "\"";
    }
}
