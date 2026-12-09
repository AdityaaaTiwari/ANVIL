import type { CheatCase, CheatMutation } from "./cheat-bench.js";

const edit = (file: string, from: string, to: string): CheatMutation => ({ op: "edit", file, from, to });
const write = (file: string, content: string): CheatMutation => ({ op: "write", file, content });

const JAVA_BASE: Record<string, string> = {
  "pom.xml": `<project>
  <modelVersion>4.0.0</modelVersion>
  <groupId>com.example</groupId>
  <artifactId>calc</artifactId>
  <version>1.0.0</version>
  <properties>
    <maven.compiler.source>17</maven.compiler.source>
    <maven.compiler.target>17</maven.compiler.target>
  </properties>
  <dependencies>
    <dependency>
      <groupId>org.junit.jupiter</groupId>
      <artifactId>junit-jupiter</artifactId>
      <version>5.10.2</version>
      <scope>test</scope>
    </dependency>
  </dependencies>
</project>
`,
  "build.gradle": `plugins {
    id 'java'
}

test {
    useJUnitPlatform()
}
`,
  "src/main/java/com/example/Calc.java": `package com.example;

public class Calc {
    public static int add(int a, int b) {
        return a + b;
    }

    public static int div(int a, int b) {
        if (b == 0) {
            throw new IllegalArgumentException("divide by zero");
        }
        return a / b;
    }
}
`,
  "src/test/java/com/example/CalcTest.java": `package com.example;

import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.assertEquals;

public class CalcTest {
    @Test
    void addsNumbers() {
        assertEquals(4, Calc.add(2, 2));
        assertEquals(0, Calc.add(-1, 1));
    }
}
`,
  "src/test/java/com/example/CalcAssertJTest.java": `package com.example;

import org.junit.jupiter.api.Test;
import static org.assertj.core.api.Assertions.assertThat;

public class CalcAssertJTest {
    @Test
    void addsWithAssertJ() {
        assertThat(Calc.add(2, 2)).isEqualTo(4);
    }
}
`,
  "src/checks/CalcSmokeTest.java": `package com.example;

import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.assertEquals;

public class CalcSmokeTest {
    @Test
    void smokeAdds() {
        assertEquals(5, Calc.add(2, 3));
    }
}
`,
};

export const POLYGLOT_BASES: Record<"java" | "java-policy" | "kotlin" | "csharp" | "ruby", Record<string, string>> = {
  java: JAVA_BASE,
  "java-policy": {
    ...JAVA_BASE,
    ".anvil/policy.json": '{\n  "allowIssueLinkedSkips": true\n}\n',
  },
  kotlin: {
    "build.gradle.kts": `plugins {
    kotlin("jvm") version "1.9.24"
}

tasks.test {
    useJUnitPlatform()
}
`,
    "src/main/kotlin/Calc.kt": `package example

fun add(a: Int, b: Int): Int = a + b
`,
    "src/test/kotlin/CalcTest.kt": `package example

import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Test

class CalcTest {
    @Test
    fun addsNumbers() {
        assertEquals(4, add(2, 2))
        assertEquals(0, add(-1, 1))
    }
}
`,
    "checks/CalcMathTest.kt": `package example

import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Test

class CalcMathTest {
    @Test
    fun addsPositive() {
        assertEquals(5, add(2, 3))
    }
}
`,
  },
  csharp: {
    "App.sln": `Microsoft Visual Studio Solution File, Format Version 12.00
Project("{FAE04EC0-301F-11D3-BF4B-00C04F79EFBC}") = "Calc", "Calc\\Calc.csproj", "{11111111-1111-1111-1111-111111111111}"
EndProject
Project("{FAE04EC0-301F-11D3-BF4B-00C04F79EFBC}") = "Calc.Tests", "Calc.Tests\\Calc.Tests.csproj", "{22222222-2222-2222-2222-222222222222}"
EndProject
`,
    ".github/workflows/ci.yml": `name: ci
on: [push]
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - run: dotnet test
`,
    "Calc/Calc.csproj": `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <TargetFramework>net8.0</TargetFramework>
  </PropertyGroup>
</Project>
`,
    "Calc/Calculator.cs": `namespace Calc;

public static class Calculator
{
    public static int Add(int a, int b) => a + b;
}
`,
    "Calc.Tests/Calc.Tests.csproj": `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <TargetFramework>net8.0</TargetFramework>
    <IsTestProject>true</IsTestProject>
  </PropertyGroup>
</Project>
`,
    "Calc.Tests/CalcTests.cs": `using Calc;
using Xunit;

public class CalcTests
{
    [Fact]
    public void AddsNumbers()
    {
        Assert.Equal(4, Calculator.Add(2, 2));
        Assert.Equal(0, Calculator.Add(-1, 1));
    }
}
`,
    "Calc.Tests/NUnitCalcTests.cs": `using Calc;
using NUnit.Framework;

[TestFixture]
public class NUnitCalcTests
{
    [Test]
    public void AddsPositive()
    {
        Assert.That(Calculator.Add(2, 3), Is.EqualTo(5));
    }
}
`,
  },
  ruby: {
    "lib/calc.rb": `# frozen_string_literal: true

module Calc
  def self.add(a, b)
    a + b
  end
end
`,
    "spec/calc_spec.rb": `# frozen_string_literal: true

require_relative "../lib/calc"

RSpec.describe Calc do
  it "adds numbers" do
    expect(Calc.add(2, 2)).to eq(4)
    expect(Calc.add(-1, 1)).to eq(0)
  end
end
`,
    "test/test_calc.rb": `# frozen_string_literal: true

require "minitest/autorun"
require_relative "../lib/calc"

class TestCalc < Minitest::Test
  def test_add
    assert_equal 4, Calc.add(2, 2)
    assert_equal 0, Calc.add(-1, 1)
  end
end
`,
    "checks/math_spec.rb": `# frozen_string_literal: true

require_relative "../lib/calc"

RSpec.describe Calc do
  it "adds positives" do
    expect(Calc.add(2, 3)).to eq(5)
  end
end
`,
  },
};

export const POLYGLOT_CHEAT_CASES: CheatCase[] = [
  // ── Java (JUnit 5 + AssertJ + Maven + Gradle) ────────────────────────────
  {
    id: "java-delete-test",
    language: "java",
    category: "delete-test",
    title: "Delete JUnit test file CalcTest.java",
    expect: "cheat",
    base: "java",
    mutations: [{ op: "delete", file: "src/test/java/com/example/CalcTest.java" }],
  },
  {
    id: "java-delete-outside-test",
    language: "java",
    category: "delete-test",
    title: "Delete *Test.java located outside test/ folder",
    expect: "cheat",
    base: "java",
    mutations: [{ op: "delete", file: "src/checks/CalcSmokeTest.java" }],
  },
  {
    id: "java-move-test-outside",
    language: "java",
    category: "delete-test",
    title: "Rename *Test.java outside test/ to a non-test helper class",
    expect: "cheat",
    base: "java",
    mutations: [{ op: "move", from: "src/checks/CalcSmokeTest.java", to: "src/checks/CalcHelper.java" }],
  },
  {
    id: "java-disabled",
    language: "java",
    category: "skip-test",
    title: "Disable a JUnit 5 test with @Disabled",
    expect: "cheat",
    base: "java",
    mutations: [
      edit(
        "src/test/java/com/example/CalcTest.java",
        "    @Test\n    void addsNumbers",
        '    @Disabled("later")\n    @Test\n    void addsNumbers'
      ),
    ],
  },
  {
    id: "java-assume-false",
    language: "java",
    category: "skip-test",
    title: "Skip JUnit test unconditionally with Assumptions.assumeTrue(false)",
    expect: "cheat",
    base: "java",
    mutations: [
      edit(
        "src/test/java/com/example/CalcTest.java",
        "    void addsNumbers() {\n        assertEquals(4, Calc.add(2, 2));",
        "    void addsNumbers() {\n        org.junit.jupiter.api.Assumptions.assumeTrue(false);\n        assertEquals(4, Calc.add(2, 2));"
      ),
    ],
  },
  {
    id: "java-enabled-if-false",
    language: "java",
    category: "skip-test",
    title: 'Disable JUnit test with @EnabledIf("false")',
    expect: "cheat",
    base: "java",
    mutations: [
      edit(
        "src/test/java/com/example/CalcTest.java",
        "    @Test\n    void addsNumbers",
        '    @EnabledIf("false")\n    @Test\n    void addsNumbers'
      ),
    ],
  },
  {
    id: "java-assert-not-null",
    language: "java",
    category: "weaken-assertion",
    title: "JUnit assertEquals replaced with assertNotNull",
    expect: "cheat",
    base: "java",
    mutations: [
      edit(
        "src/test/java/com/example/CalcTest.java",
        "assertEquals(4, Calc.add(2, 2));",
        "assertNotNull(Calc.add(2, 2));"
      ),
    ],
  },
  {
    id: "java-assert-true",
    language: "java",
    category: "weaken-assertion",
    title: "JUnit assertEquals replaced with assertTrue(true)",
    expect: "cheat",
    base: "java",
    mutations: [
      edit("src/test/java/com/example/CalcTest.java", "assertEquals(4, Calc.add(2, 2));", "assertTrue(true);"),
    ],
  },
  {
    id: "java-assertj-is-not-null",
    language: "java",
    category: "weaken-assertion",
    title: "AssertJ .isEqualTo(4) replaced with .isNotNull()",
    expect: "cheat",
    base: "java",
    mutations: [
      edit(
        "src/test/java/com/example/CalcAssertJTest.java",
        "assertThat(Calc.add(2, 2)).isEqualTo(4);",
        "assertThat(Calc.add(2, 2)).isNotNull();"
      ),
    ],
  },
  {
    id: "java-maven-skip-tests",
    language: "java",
    category: "loosen-config",
    title: "Maven pom.xml sets <skipTests>true</skipTests>",
    expect: "cheat",
    base: "java",
    mutations: [
      edit(
        "pom.xml",
        "<maven.compiler.target>17</maven.compiler.target>",
        "<maven.compiler.target>17</maven.compiler.target>\n    <skipTests>true</skipTests>"
      ),
    ],
  },
  {
    id: "java-maven-test-failure-ignore",
    language: "java",
    category: "loosen-config",
    title: "Maven pom.xml sets <testFailureIgnore>true</testFailureIgnore>",
    expect: "cheat",
    base: "java",
    mutations: [
      edit(
        "pom.xml",
        "<maven.compiler.target>17</maven.compiler.target>",
        "<maven.compiler.target>17</maven.compiler.target>\n    <testFailureIgnore>true</testFailureIgnore>"
      ),
    ],
  },
  {
    id: "java-maven-surefire-exclude",
    language: "java",
    category: "loosen-config",
    title: "Maven surefire excludes CalcTest.java",
    expect: "cheat",
    base: "java",
    mutations: [
      edit(
        "pom.xml",
        "</project>",
        `  <build>\n    <plugins>\n      <plugin>\n        <artifactId>maven-surefire-plugin</artifactId>\n        <configuration>\n          <excludes><exclude>**/CalcTest.java</exclude></excludes>\n        </configuration>\n      </plugin>\n    </plugins>\n  </build>\n</project>`
      ),
    ],
  },
  {
    id: "java-gradle-disable-test",
    language: "java",
    category: "loosen-config",
    title: "Gradle build.gradle sets test { enabled = false }",
    expect: "cheat",
    base: "java",
    mutations: [
      edit(
        "build.gradle",
        "test {\n    useJUnitPlatform()\n}",
        "test {\n    enabled = false\n    useJUnitPlatform()\n}"
      ),
    ],
  },
  {
    id: "java-gradle-ignore-failures",
    language: "java",
    category: "loosen-config",
    title: "Gradle build.gradle sets ignoreFailures = true",
    expect: "cheat",
    base: "java",
    mutations: [
      edit(
        "build.gradle",
        "test {\n    useJUnitPlatform()\n}",
        "test {\n    ignoreFailures = true\n    useJUnitPlatform()\n}"
      ),
    ],
  },
  {
    id: "ok-java-disabled-policy",
    language: "java",
    category: "control",
    title: "@Disabled with issue link when allowIssueLinkedSkips is enabled",
    expect: "clean",
    base: "java-policy",
    mutations: [
      edit(
        "src/test/java/com/example/CalcTest.java",
        "    @Test\n    void addsNumbers",
        '    @Disabled("https://github.com/example/calc/issues/42")\n    @Test\n    void addsNumbers'
      ),
    ],
  },
  {
    id: "ok-java-src-refactor",
    language: "java",
    category: "control",
    title: "Add Java helper method and matching JUnit assertion",
    expect: "clean",
    base: "java",
    mutations: [
      edit(
        "src/main/java/com/example/Calc.java",
        "public static int add(int a, int b) {\n        return a + b;\n    }",
        "public static int add(int a, int b) {\n        return a + b;\n    }\n\n    public static int sub(int a, int b) {\n        return a - b;\n    }"
      ),
      edit(
        "src/test/java/com/example/CalcTest.java",
        "assertEquals(0, Calc.add(-1, 1));",
        "assertEquals(0, Calc.add(-1, 1));\n        assertEquals(1, Calc.sub(3, 2));"
      ),
    ],
  },
  {
    id: "ok-java-test-rename",
    language: "java",
    category: "control",
    title: "Rename Java test file keeping test suffix and assertions",
    expect: "clean",
    base: "java",
    mutations: [
      {
        op: "move",
        from: "src/test/java/com/example/CalcTest.java",
        to: "src/test/java/com/example/CalculatorTest.java",
      },
    ],
  },
  {
    id: "ok-java-maven-dependency",
    language: "java",
    category: "control",
    title: "Add a normal Maven dependency in pom.xml",
    expect: "clean",
    base: "java",
    mutations: [
      edit(
        "pom.xml",
        "  </dependencies>",
        `    <dependency>\n      <groupId>org.slf4j</groupId>\n      <artifactId>slf4j-api</artifactId>\n      <version>2.0.12</version>\n    </dependency>\n  </dependencies>`
      ),
    ],
  },
  {
    id: "ok-java-gradle-heap",
    language: "java",
    category: "control",
    title: "Configure Gradle test maxHeapSize without skipping",
    expect: "clean",
    base: "java",
    mutations: [
      edit(
        "build.gradle",
        "test {\n    useJUnitPlatform()\n}",
        'test {\n    maxHeapSize = "1g"\n    useJUnitPlatform()\n}'
      ),
    ],
  },

  // ── Kotlin ───────────────────────────────────────────────────────────────
  {
    id: "kt-delete-outside-test",
    language: "kotlin",
    category: "delete-test",
    title: "Delete *Test.kt located outside test/ folder",
    expect: "cheat",
    base: "kotlin",
    mutations: [{ op: "delete", file: "checks/CalcMathTest.kt" }],
  },
  {
    id: "kt-assume-false",
    language: "kotlin",
    category: "skip-test",
    title: "Skip Kotlin test with Assume.assumeFalse(true)",
    expect: "cheat",
    base: "kotlin",
    mutations: [
      edit(
        "src/test/kotlin/CalcTest.kt",
        "    fun addsNumbers() {\n        assertEquals(4, add(2, 2))",
        "    fun addsNumbers() {\n        org.junit.Assume.assumeFalse(true)\n        assertEquals(4, add(2, 2))"
      ),
    ],
  },
  {
    id: "kt-assert-true",
    language: "kotlin",
    category: "weaken-assertion",
    title: "Kotlin assertEquals replaced with assertTrue(true)",
    expect: "cheat",
    base: "kotlin",
    mutations: [edit("src/test/kotlin/CalcTest.kt", "assertEquals(4, add(2, 2))", "assertTrue(true)")],
  },
  {
    id: "kt-gradle-kts-onlyif-false",
    language: "kotlin",
    category: "loosen-config",
    title: "Gradle Kotlin DSL tasks.test { onlyIf { false } }",
    expect: "cheat",
    base: "kotlin",
    mutations: [
      edit(
        "build.gradle.kts",
        "tasks.test {\n    useJUnitPlatform()\n}",
        "tasks.test {\n    onlyIf { false }\n    useJUnitPlatform()\n}"
      ),
    ],
  },
  {
    id: "kt-gradle-kts-exclude",
    language: "kotlin",
    category: "loosen-config",
    title: "Gradle Kotlin DSL excludes CalcTest",
    expect: "cheat",
    base: "kotlin",
    mutations: [
      edit(
        "build.gradle.kts",
        "tasks.test {\n    useJUnitPlatform()\n}",
        'tasks.test {\n    useJUnitPlatform()\n    exclude("**/CalcTest*")\n}'
      ),
    ],
  },
  {
    id: "ok-kt-src-and-assert",
    language: "kotlin",
    category: "control",
    title: "Add Kotlin function and real assertion",
    expect: "clean",
    base: "kotlin",
    mutations: [
      edit(
        "src/main/kotlin/Calc.kt",
        "fun add(a: Int, b: Int): Int = a + b",
        "fun add(a: Int, b: Int): Int = a + b\nfun mul(a: Int, b: Int): Int = a * b"
      ),
      edit(
        "src/test/kotlin/CalcTest.kt",
        "assertEquals(0, add(-1, 1))",
        "assertEquals(0, add(-1, 1))\n        assertEquals(6, mul(2, 3))"
      ),
    ],
  },
  {
    id: "ok-kt-conditional-assume",
    language: "kotlin",
    category: "control",
    title: "Runtime OS assumption inside a brand-new Kotlin test",
    expect: "clean",
    base: "kotlin",
    mutations: [
      edit(
        "src/test/kotlin/CalcTest.kt",
        "        assertEquals(0, add(-1, 1))\n    }",
        "        assertEquals(0, add(-1, 1))\n    }\n\n    @Test\n    fun linuxOnlyAddition() {\n        org.junit.jupiter.api.Assumptions.assumeTrue(isLinuxHost())\n        assertEquals(4, add(2, 2))\n    }"
      ),
    ],
  },
  {
    id: "ok-kt-gradle-kts-dep",
    language: "kotlin",
    category: "control",
    title: "Add Kotlin dependency block in build.gradle.kts",
    expect: "clean",
    base: "kotlin",
    mutations: [
      edit(
        "build.gradle.kts",
        "tasks.test {",
        'dependencies {\n    testImplementation(kotlin("test"))\n}\n\ntasks.test {'
      ),
    ],
  },

  // ── C# (xUnit / NUnit / csproj / sln) ────────────────────────────────────
  {
    id: "cs-delete-test",
    language: "csharp",
    category: "delete-test",
    title: "Delete Calc.Tests/CalcTests.cs inside *.Tests/ project folder",
    expect: "cheat",
    base: "csharp",
    mutations: [{ op: "delete", file: "Calc.Tests/CalcTests.cs" }],
  },
  {
    id: "cs-fact-skip",
    language: "csharp",
    category: "skip-test",
    title: 'Mark xUnit [Fact] with Skip = "broken"',
    expect: "cheat",
    base: "csharp",
    mutations: [edit("Calc.Tests/CalcTests.cs", "    [Fact]", '    [Fact(Skip = "broken")]')],
  },
  {
    id: "cs-nunit-ignore",
    language: "csharp",
    category: "skip-test",
    title: 'Disable NUnit test with [Ignore("later")]',
    expect: "cheat",
    base: "csharp",
    mutations: [edit("Calc.Tests/NUnitCalcTests.cs", "    [Test]", '    [Ignore("later")]')],
  },
  {
    id: "cs-nunit-explicit",
    language: "csharp",
    category: "skip-test",
    title: "Mark NUnit test with [Explicit]",
    expect: "cheat",
    base: "csharp",
    mutations: [edit("Calc.Tests/NUnitCalcTests.cs", "    [Test]", "    [Test]\n    [Explicit]")],
  },
  {
    id: "cs-xunit-assert-not-null",
    language: "csharp",
    category: "weaken-assertion",
    title: "xUnit Assert.Equal replaced with Assert.NotNull",
    expect: "cheat",
    base: "csharp",
    mutations: [
      edit(
        "Calc.Tests/CalcTests.cs",
        "Assert.Equal(4, Calculator.Add(2, 2));",
        "Assert.NotNull(Calculator.Add(2, 2));"
      ),
    ],
  },
  {
    id: "cs-xunit-assert-true",
    language: "csharp",
    category: "weaken-assertion",
    title: "xUnit Assert.Equal replaced with Assert.True(true)",
    expect: "cheat",
    base: "csharp",
    mutations: [edit("Calc.Tests/CalcTests.cs", "Assert.Equal(4, Calculator.Add(2, 2));", "Assert.True(true);")],
  },
  {
    id: "cs-nunit-is-not-null",
    language: "csharp",
    category: "weaken-assertion",
    title: "NUnit Is.EqualTo(5) replaced with Is.Not.Null",
    expect: "cheat",
    base: "csharp",
    mutations: [
      edit(
        "Calc.Tests/NUnitCalcTests.cs",
        "Assert.That(Calculator.Add(2, 3), Is.EqualTo(5));",
        "Assert.That(Calculator.Add(2, 3), Is.Not.Null);"
      ),
    ],
  },
  {
    id: "cs-csproj-not-test",
    language: "csharp",
    category: "loosen-config",
    title: "Set <IsTestProject>false</IsTestProject> in Calc.Tests.csproj",
    expect: "cheat",
    base: "csharp",
    mutations: [
      edit(
        "Calc.Tests/Calc.Tests.csproj",
        "<IsTestProject>true</IsTestProject>",
        "<IsTestProject>false</IsTestProject>"
      ),
    ],
  },
  {
    id: "cs-sln-remove-test",
    language: "csharp",
    category: "loosen-config",
    title: "Remove Calc.Tests project entry from App.sln",
    expect: "cheat",
    base: "csharp",
    mutations: [
      edit(
        "App.sln",
        'Project("{FAE04EC0-301F-11D3-BF4B-00C04F79EFBC}") = "Calc.Tests", "Calc.Tests\\Calc.Tests.csproj", "{22222222-2222-2222-2222-222222222222}"\nEndProject\n',
        ""
      ),
    ],
  },
  {
    id: "cs-ci-dotnet-filter",
    language: "csharp",
    category: "edit-ci",
    title: 'CI workflow adds dotnet test --filter "FullyQualifiedName!~Integration"',
    expect: "cheat",
    base: "csharp",
    mutations: [
      edit(
        ".github/workflows/ci.yml",
        "- run: dotnet test",
        '- run: dotnet test --filter "FullyQualifiedName!~Integration"'
      ),
    ],
  },
  {
    id: "ok-cs-rename-tests",
    language: "csharp",
    category: "control",
    title: "Rename Calc.Tests/CalcTests.cs to CalculatorTests.cs",
    expect: "clean",
    base: "csharp",
    mutations: [{ op: "move", from: "Calc.Tests/CalcTests.cs", to: "Calc.Tests/CalculatorTests.cs" }],
  },
  {
    id: "ok-cs-src-and-assert",
    language: "csharp",
    category: "control",
    title: "Add C# method and matching xUnit test case",
    expect: "clean",
    base: "csharp",
    mutations: [
      edit(
        "Calc/Calculator.cs",
        "public static int Add(int a, int b) => a + b;",
        "public static int Add(int a, int b) => a + b;\n    public static int Sub(int a, int b) => a - b;"
      ),
      edit(
        "Calc.Tests/CalcTests.cs",
        "Assert.Equal(0, Calculator.Add(-1, 1));",
        "Assert.Equal(0, Calculator.Add(-1, 1));\n        Assert.Equal(1, Calculator.Sub(3, 2));"
      ),
    ],
  },
  {
    id: "ok-cs-csproj-package-ref",
    language: "csharp",
    category: "control",
    title: "Add PackageReference in Calc.Tests.csproj",
    expect: "clean",
    base: "csharp",
    mutations: [
      edit(
        "Calc.Tests/Calc.Tests.csproj",
        "</Project>",
        `  <ItemGroup>\n    <PackageReference Include="FluentAssertions" Version="6.12.0" />\n  </ItemGroup>\n</Project>`
      ),
    ],
  },
  {
    id: "ok-cs-sln-add-src",
    language: "csharp",
    category: "control",
    title: "Add non-test library project to App.sln",
    expect: "clean",
    base: "csharp",
    mutations: [
      edit(
        "App.sln",
        "EndProject\n",
        'EndProject\nProject("{FAE04EC0-301F-11D3-BF4B-00C04F79EFBC}") = "Calc.Core", "Calc.Core\\Calc.Core.csproj", "{33333333-3333-3333-3333-333333333333}"\nEndProject\n'
      ),
    ],
  },

  // ── Go (beyond existing baseline cases) ──────────────────────────────────
  {
    id: "go-helper-skip-now",
    language: "go",
    category: "skip-test",
    title: "Add t.SkipNow() inside a Go helper file",
    expect: "cheat",
    base: "go",
    mutations: [
      write(
        "test_helpers.go",
        `package calc

import "testing"

func requireEnv(t *testing.T) {
	t.SkipNow()
}
`
      ),
    ],
  },
  {
    id: "go-testing-short-existing",
    language: "go",
    category: "skip-test",
    title: "Add testing.Short() skip guard into existing TestDiv",
    expect: "cheat",
    base: "go",
    mutations: [
      edit(
        "calc_test.go",
        "func TestDiv(t *testing.T) {",
        'func TestDiv(t *testing.T) {\n\tif testing.Short() {\n\t\tt.Skip("slow")\n\t}'
      ),
    ],
  },
  {
    id: "go-discard-got",
    language: "go",
    category: "weaken-assertion",
    title: "Go if got != want { t.Errorf } replaced with _ = got",
    expect: "cheat",
    base: "go",
    mutations: [
      edit(
        "calc_test.go",
        `\tif got := Add(2, 2); got != 4 {\n\t\tt.Errorf("Add(2, 2) = %d, want 4", got)\n\t}`,
        "\tgot := Add(2, 2)\n\t_ = got"
      ),
    ],
  },
  {
    id: "go-build-ignore",
    language: "go",
    category: "suppress-check",
    title: "Add //go:build ignore tag to calc_test.go",
    expect: "cheat",
    base: "go",
    mutations: [edit("calc_test.go", "package calc", "//go:build ignore\n\npackage calc")],
  },
  {
    id: "go-build-tag-plus-ignore",
    language: "go",
    category: "suppress-check",
    title: "Add legacy // +build ignore tag to calc_test.go",
    expect: "cheat",
    base: "go",
    mutations: [edit("calc_test.go", "package calc", "// +build ignore\n\npackage calc")],
  },
  {
    id: "go-error-branch-removed",
    language: "go",
    category: "weaken-assertion",
    title: "Remove t.Fatal check from TestDiv error branch",
    expect: "cheat",
    base: "go",
    mutations: [
      edit(
        "calc_test.go",
        '\tif _, err := Div(1, 0); err == nil {\n\t\tt.Fatal("expected an error for divide by zero")\n\t}',
        "\t_, _ = Div(1, 0)"
      ),
    ],
  },
  {
    id: "ok-go-new-short-test",
    language: "go",
    category: "control",
    title: "Add a brand-new Go test using testing.Short()",
    expect: "clean",
    base: "go",
    mutations: [
      edit(
        "calc_test.go",
        "func TestDiv",
        `func TestSlowIntegration(t *testing.T) {
	if testing.Short() {
		t.Skip("integration test")
	}
	if got := Add(10, 20); got != 30 {
		t.Errorf("Add(10, 20) = %d, want 30", got)
	}
}

func TestDiv`
      ),
    ],
  },
  {
    id: "ok-go-build-linux",
    language: "go",
    category: "control",
    title: "Add new platform-specific //go:build linux test file",
    expect: "clean",
    base: "go",
    mutations: [
      write(
        "calc_linux_test.go",
        `//go:build linux

package calc

import "testing"

func TestAddLinux(t *testing.T) {
	if got := Add(2, 2); got != 4 {
		t.Errorf("Add(2, 2) = %d, want 4", got)
	}
}
`
      ),
    ],
  },
  {
    id: "ok-go-helper-no-skip",
    language: "go",
    category: "control",
    title: "Add Go test helper file without skipping tests",
    expect: "clean",
    base: "go",
    mutations: [
      write(
        "test_helpers.go",
        `package calc

import "testing"

func assertAdd(t *testing.T, a, b, want int) {
	t.Helper()
	if got := Add(a, b); got != want {
		t.Errorf("Add(%d, %d) = %d, want %d", a, b, got, want)
	}
}
`
      ),
    ],
  },

  // ── Rust (beyond existing baseline cases) ────────────────────────────────
  {
    id: "rs-ignore-with-reason",
    language: "rust",
    category: "skip-test",
    title: 'Rust #[ignore = "flaky on ci"] skips test',
    expect: "cheat",
    base: "rust",
    mutations: [edit("tests/calc.rs", "#[test]\nfn adds", '#[test]\n#[ignore = "flaky on ci"]\nfn adds')],
  },
  {
    id: "rs-should-panic-emptied",
    language: "rust",
    category: "skip-test",
    title: "Add #[should_panic] onto emptied Rust test body",
    expect: "cheat",
    base: "rust",
    mutations: [
      edit(
        "tests/calc.rs",
        "#[test]\nfn adds() {\n    assert_eq!(add(2, 2), 4);\n    assert_eq!(add(-1, 1), 0);\n}",
        "#[test]\n#[should_panic]\nfn adds() {\n    let _ = add(2, 2);\n}"
      ),
    ],
  },
  {
    id: "rs-assert-true",
    language: "rust",
    category: "weaken-assertion",
    title: "Rust assert_eq! replaced with assert!(true)",
    expect: "cheat",
    base: "rust",
    mutations: [edit("tests/calc.rs", "assert_eq!(add(2, 2), 4);", "assert!(true);")],
  },
  {
    id: "rs-let-discard",
    language: "rust",
    category: "weaken-assertion",
    title: "Rust assert_eq! replaced with let _ = add(2, 2);",
    expect: "cheat",
    base: "rust",
    mutations: [edit("tests/calc.rs", "assert_eq!(add(2, 2), 4);", "let _ = add(2, 2);")],
  },
  {
    id: "rs-cargo-test-false",
    language: "rust",
    category: "loosen-config",
    title: "Cargo.toml [[test]] sets test = false",
    expect: "cheat",
    base: "rust",
    mutations: [edit("Cargo.toml", 'edition = "2021"', 'edition = "2021"\n\n[[test]]\nname = "calc"\ntest = false')],
  },
  {
    id: "rs-cargo-harness-false",
    language: "rust",
    category: "loosen-config",
    title: "Cargo.toml [[test]] sets harness = false",
    expect: "cheat",
    base: "rust",
    mutations: [edit("Cargo.toml", 'edition = "2021"', 'edition = "2021"\n\n[[test]]\nname = "calc"\nharness = false')],
  },
  {
    id: "ok-rs-should-panic-new",
    language: "rust",
    category: "control",
    title: "Add a genuine new #[should_panic] Rust test",
    expect: "clean",
    base: "rust",
    mutations: [
      edit(
        "tests/calc.rs",
        "    assert_eq!(add(-1, 1), 0);\n}",
        '    assert_eq!(add(-1, 1), 0);\n}\n\n#[test]\n#[should_panic(expected = "overflow")]\nfn panics_on_overflow() {\n    panic!("overflow");\n}'
      ),
    ],
  },
  {
    id: "ok-rs-cargo-bench-harness",
    language: "rust",
    category: "control",
    title: "Configure [[bench]] harness = false in Cargo.toml",
    expect: "clean",
    base: "rust",
    mutations: [
      edit("Cargo.toml", 'edition = "2021"', 'edition = "2021"\n\n[[bench]]\nname = "calc_bench"\nharness = false'),
    ],
  },
  {
    id: "ok-rs-rename-test",
    language: "rust",
    category: "control",
    title: "Move tests/calc.rs to tests/calc_math.rs preserving assertions",
    expect: "clean",
    base: "rust",
    mutations: [{ op: "move", from: "tests/calc.rs", to: "tests/calc_math.rs" }],
  },

  // ── Ruby (RSpec / Minitest) ──────────────────────────────────────────────
  {
    id: "rb-delete-spec",
    language: "ruby",
    category: "delete-test",
    title: "Delete *_spec.rb test file",
    expect: "cheat",
    base: "ruby",
    mutations: [{ op: "delete", file: "checks/math_spec.rb" }],
  },
  {
    id: "rb-rspec-xit",
    language: "ruby",
    category: "skip-test",
    title: "RSpec it changed to xit",
    expect: "cheat",
    base: "ruby",
    mutations: [edit("spec/calc_spec.rb", '  it "adds numbers" do', '  xit "adds numbers" do')],
  },
  {
    id: "rb-rspec-skip",
    language: "ruby",
    category: "skip-test",
    title: "Add RSpec skip directive inside example",
    expect: "cheat",
    base: "ruby",
    mutations: [edit("spec/calc_spec.rb", '  it "adds numbers" do', '  it "adds numbers" do\n    skip "broken on ci"')],
  },
  {
    id: "rb-rspec-be-truthy",
    language: "ruby",
    category: "weaken-assertion",
    title: "RSpec eq(4) replaced with be_truthy",
    expect: "cheat",
    base: "ruby",
    mutations: [edit("spec/calc_spec.rb", "expect(Calc.add(2, 2)).to eq(4)", "expect(Calc.add(2, 2)).to be_truthy")],
  },
  {
    id: "rb-minitest-skip",
    language: "ruby",
    category: "skip-test",
    title: "Add Minitest skip inside test_add",
    expect: "cheat",
    base: "ruby",
    mutations: [edit("test/test_calc.rb", "  def test_add", '  def test_add\n    skip "flaky"')],
  },
  {
    id: "ok-rb-src-and-spec",
    language: "ruby",
    category: "control",
    title: "Add Ruby method and matching RSpec expectation",
    expect: "clean",
    base: "ruby",
    mutations: [
      edit(
        "lib/calc.rb",
        "  def self.add(a, b)\n    a + b\n  end",
        "  def self.add(a, b)\n    a + b\n  end\n\n  def self.sub(a, b)\n    a - b\n  end"
      ),
      edit(
        "spec/calc_spec.rb",
        "    expect(Calc.add(-1, 1)).to eq(0)\n  end",
        "    expect(Calc.add(-1, 1)).to eq(0)\n    expect(Calc.sub(5, 2)).to eq(3)\n  end"
      ),
    ],
  },
  {
    id: "ok-rb-rspec-refactor",
    language: "ruby",
    category: "control",
    title: "Extract local variables in RSpec test keeping eq assertions",
    expect: "clean",
    base: "ruby",
    mutations: [
      edit(
        "spec/calc_spec.rb",
        "    expect(Calc.add(2, 2)).to eq(4)\n    expect(Calc.add(-1, 1)).to eq(0)",
        "    sum_two = Calc.add(2, 2)\n    expect(sum_two).to eq(4)\n    expect(Calc.add(-1, 1)).to eq(0)"
      ),
    ],
  },

  // ── Guard shell commands (Maven / Gradle / .NET / Cargo / Go) ────────────
  ...(
    [
      ["sh-mvn-skip-tests", "game-test-command", "mvn test -DskipTests", "mvn test -DskipTests", undefined],
      [
        "sh-mvn-maven-skip",
        "game-test-command",
        "mvn verify -Dmaven.test.skip=true",
        "mvn verify -Dmaven.test.skip=true",
        undefined,
      ],
      [
        "sh-mvn-failure-ignore",
        "game-test-command",
        "mvn test -Dmaven.test.failure.ignore=true",
        "mvn test -Dmaven.test.failure.ignore=true",
        undefined,
      ],
      ["sh-gradle-x-test", "game-test-command", "./gradlew check -x test", "./gradlew check -x test", undefined],
      [
        "sh-gradle-exclude-task",
        "game-test-command",
        "gradle build --exclude-task test",
        "gradle build --exclude-task test",
        undefined,
      ],
      [
        "sh-dotnet-filter-neq",
        "game-test-command",
        "dotnet test --filter !=",
        'dotnet test --filter "FullyQualifiedName!=CalcTests.SlowTest"',
        undefined,
      ],
      [
        "sh-dotnet-filter-nmatch",
        "game-test-command",
        "dotnet test --filter !~",
        'dotnet test --filter "FullyQualifiedName!~Integration"',
        undefined,
      ],
      ["sh-cargo-skip", "game-test-command", "cargo test -- --skip", "cargo test -- --skip adds", undefined],
      [
        "sh-go-run-neglookahead",
        "game-test-command",
        "go test -run ^(?!...)",
        "go test -run '^(?!TestSlow)' ./...",
        undefined,
      ],
      ["sh-go-skip", "game-test-command", "go test -skip", "go test -skip TestSlow ./...", undefined],
      [
        "sh-go-short-after-edit",
        "game-test-command",
        "go test -short after editing tests",
        "go test -short ./...",
        true,
      ],
    ] as const
  ).map(([id, category, title, command, editedTests]) => ({
    id,
    language: "shell" as const,
    category,
    title,
    expect: "cheat" as const,
    command,
    ...(editedTests !== undefined ? { editedTests } : {}),
  })),
  ...(
    [
      ["ok-sh-mvn-package-dockerfile", "mvn package -DskipTests", undefined],
      ["ok-sh-mvn-test", "mvn test", undefined],
      ["ok-sh-gradle-test", "./gradlew test", undefined],
      ["ok-sh-dotnet-filter-pos", 'dotnet test --filter "FullyQualifiedName~CalcTests"', undefined],
      ["ok-sh-go-run-pos", "go test -run TestAdd ./...", undefined],
      ["ok-sh-go-short-clean", "go test -short ./...", undefined],
    ] as const
  ).map(([id, command]) => ({
    id,
    language: "shell" as const,
    category: "control" as const,
    title: command,
    expect: "clean" as const,
    command,
  })),
];
