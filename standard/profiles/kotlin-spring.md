---
name: kotlin-spring
title: Kotlin on Spring Boot
summary: A Kotlin JVM service on Spring Boot 4 and Spring MVC, typically an internal HTTP service with no UI of its own, built with Gradle and checked with spotless, ktlint and detekt.
references: ci, test-harness
checks: agent-files
---

<!-- slot: stack -->
- **Shape.** An internal HTTP service with no UI. Users reach it through another app, called
  the consuming app below.
- **Language.** Kotlin 2 on the JVM, with a JDK 25 toolchain.
- **Framework.** Spring Boot 4, Spring MVC, Bean Validation, Jackson 3 with its Kotlin module.
- **Build.** Gradle 9, run through its wrapper, with a version catalog.
- **Tests and tooling.** JUnit Jupiter with kotest assertions, spotless running ktlint, detekt.
<!-- /slot -->

<!-- slot: 0 -->
Use this framework primitive for each concern: [waiting]

| Concern            | Use                                                    | Not                                              |
| ------------------ | ------------------------------------------------------ | ------------------------------------------------ |
| HTTP endpoints     | Spring MVC `@RestController`                           | servlet code that parses requests by hand        |
| Request validation | Bean Validation on data-class DTOs ([§8](#8-domain--service-layer-and-validation)) | `if` checks in controllers |
| JSON               | Jackson 3 with `jackson-module-kotlin`                 | hand-built or regex-parsed JSON, in tests too    |
| Error responses    | `@RestControllerAdvice` returning `ProblemDetail`      | `ResponseStatusException`, try/catch in handlers |
| Configuration      | `@ConfigurationProperties` data classes                | `@Value` strings spread across beans             |
| Wiring             | constructor injection                                  | `@Autowired lateinit var` fields                 |
| Health probes      | Spring Boot Actuator                                   | a hand-written health endpoint                   |
| Per-caller auth    | Spring Security, once callers have identities or roles | session or role checks of your own               |

- **Put the `@SpringBootApplication` class in the root package.** [waiting] Default component scanning
  then reaches every slice. A `scanBasePackages` attribute means the class is misplaced.
<!-- /slot -->

<!-- slot: 1 -->
- **Set two compiler options in `kotlin { compilerOptions }`.** [waiting]
  - `allWarningsAsErrors = true` fails the build on any warning.
  - `-Xjsr305=strict` turns the nullability annotations on Java APIs into Kotlin types.
- **Make a helper `private` to its class or file.** [waiting] What is not private is the API. `internal`
  covers the whole Gradle module, so it hides nothing between the slices of one service.
<!-- /slot -->

<!-- slot: 2 -->
- **spotless** applies `ktlint()` to `kotlin` and `kotlinGradle` sources. [waiting] Use ktlint's default
  `ktlint_official` style, and put any exception in `.editorconfig`.
- **detekt** runs with `buildUponDefaultConfig = true` over `config/detekt.yml`. [waiting]
  - Use the detekt release built against the project's Kotlin version, because detekt analyzes
    code with its own embedded compiler.
  - Its `NamedArguments` and `ForbiddenMethodCall` rules need type resolution. Only the
    `detektMain` and `detektTest` tasks provide it.
- **Import Spring Boot's BOM with Gradle's `platform()`.** [waiting] The
  `io.spring.dependency-management` plugin rewrites the Kotlin version in every configuration,
  detekt's included, and detekt then fails.

```kotlin
// build.gradle.kts
val lint by tasks.registering { dependsOn("detektMain", "detektTest") }
val typecheck by tasks.registering { dependsOn("compileKotlin", "compileTestKotlin") }
tasks.check { dependsOn(lint) }
```

**Gradle's `check` task is not the standard's `check` step.** [waiting] The Gradle task depends on
`spotlessCheck`, `lint` and `test`, so `./gradlew build` runs the gate in CI. The standard's
step runs the formatter alone:

| Step        | Runs                                                                           |
| ----------- | ------------------------------------------------------------------------------ |
| `check`     | `./gradlew spotlessCheck` (`spotlessApply` fixes)                              |
| `lint`      | `./gradlew lint`, detekt with type resolution over main and test               |
| `typecheck` | `./gradlew typecheck`, the Kotlin compile of main and test                     |
| `test`      | `./gradlew test`                                                               |
| `test:e2e`  | none of its own: the consuming app's suite ([§11.1](#111-end-to-end-coverage)) |

**The sync copies one check into `standards/`, beside this file.** [check: standards:check] `standards:check` runs it, and it
needs Node and git alone. **`agent-files`** counts the characters of `AGENTS.md`, `CLAUDE.md` and the
rules that an agent loads ([§5.4](#54-agent-instructions)). No app switches it off.
<!-- /slot -->

<!-- slot: 3 -->
- **Files:** [waiting] PascalCase, named for the top-level type they hold.
- **Packages:** [waiting] one lowercase word, one package per slice (`com.arcnovus.<app>.order`).
- **Constants:** [waiting] `const val` in `SCREAMING_SNAKE_CASE`.
- **Test classes:** [waiting] `<Subject>Test`.
- **Give the service no `Service` or `Impl` suffix.** [waiting] Name it for what it does: an agent noun
  for a capability (`TextExtractor`), the plural for an aggregate (`Orders`). Other layers
  carry Spring's suffixes (`OrderController`, `OrderRepository`).
<!-- /slot -->

<!-- slot: 4 -->
A slice is a package under the root package, and the file name states the layer: [waiting]

| File                   | Layer                                                                          |
| ---------------------- | ------------------------------------------------------------------------------ |
| `<Slice>Controller.kt` | The transport edge: a `@RestController` over the service                       |
| `<Slice>Dtos.kt`       | Wire types: `*Payload` request bodies with Bean Validation, `*Response` bodies |
| `<Service>.kt`         | The service, the slice's only entry point ([§3](#3-naming))                    |
| `<Slice>Repository.kt` | Data access, once the service has a database                                   |

- **Put one public type in each file.** [waiting] A type that exists only to serve it (its result data
  class, its failure union) goes in the same file.
- **Mirror the package under `src/test/kotlin` for tests.** [waiting]
- **Put code that no slice owns in its fixed package:** [waiting]
  - the root package holds the `@SpringBootApplication` class alone
  - `error` holds the app error and its advice ([§9](#9-errors-and-middleware))
  - `auth` holds the bearer filter
  - `lib` holds shared modules with no owning slice (`Result`, the `Clock`)
<!-- /slot -->

<!-- slot: 5 -->
- **Write a module doc comment as the KDoc on the file's primary declaration**, where
  [§5.3](#53-comments) calls for one. [waiting; judgment]
- **Activate detekt's `ClassOrdering`.** [waiting] Put each private helper beneath its first caller.
- **Initializers run top to bottom.** [waiting] When an initializer calls a function that reads a property
  declared further down, the function sees that property at its JVM default (`null`, `0`,
  `false`), whatever its declared type.
<!-- /slot -->

<!-- slot: 5.1 -->
The named-argument form is **named arguments at the call site**. [waiting] For a group of values that
travels together, it is one parameter data class ([§13](#13-code-smell-baseline), Data Clumps).
detekt's `NamedArguments` checks it, with `allowedArguments: 1` and
`ignoreArgumentsMatchingNames: true`.

- **An argument named for its parameter needs no label.** [note] `place(context, input)` passes, and
  the two swapped fails.
- **Java calls stay positional**, because Java parameters have no stable names. [note]
<!-- /slot -->

<!-- slot: 5.2 -->
- **Return several values as a data class, and read them by property name.** [waiting] Never return
  `Pair` or `Triple`.
- **Never destructure a data class positionally.** [waiting] Destructuring binds by declaration order, so
  reordering two properties of one type swaps them with no error.
- **Put the `Result` in `lib/Result.kt`.** [waiting] Its explicit import takes precedence over the default
  `kotlin.Result`. The caller narrows it with an exhaustive `when`.

```kotlin
sealed interface Result<out T, out E : Failure> {
    data class Ok<out T>(val value: T) : Result<T, Nothing>
    data class Err<out E : Failure>(val error: E) : Result<Nothing, E>
}
interface Failure { val code: String }

sealed class OrderMatchFailure(override val code: String) : Failure {
    data object NoMatch : OrderMatchFailure("NO_MATCH")
    data class Ambiguous(val candidates: List<Order>) : OrderMatchFailure("AMBIGUOUS")
}
```

- **Never use `kotlin.Result` or a Result library.** [waiting] `kotlin.Result` and `runCatching` take any
  `Throwable` as the failure, so the caller gets no typed union. `runCatching` is also a
  catch-all.
- **Roll back a transaction on every exception.** [waiting] Declare
  `@Transactional(rollbackFor = [Exception::class])`. Spring's default rolls back only on
  unchecked exceptions, and Kotlin does not flag a Java checked one such as `IOException`.
<!-- /slot -->

<!-- slot: 6 -->
- **Authenticate the caller with a shared bearer token.** [waiting] A `OncePerRequestFilter` checks the
  token on every request except the health probe. Compare the `Authorization` header with
  `MessageDigest.isEqual`, whose running time does not depend on where the bytes differ.
- **Fail startup on a blank token outside the `local` profile.** [waiting] The filter's constructor throws
  when the token is blank and `environment.matchesProfiles("local")` is false. A deployment
  missing its secret then refuses to start.
  - `application.yml` reads the token from `${INTERNAL_AUTH_TOKEN:}`.
  - The build activates `local` on `bootRun` alone
    (`tasks.bootRun { systemProperty("spring.profiles.active", "local") }`). Local development
    and the consuming app's E2E test harness use `bootRun`.
<!-- /slot -->

<!-- slot: 7.1 -->
**§7 applies once the service has a database.** [judgment: design] Write an ADR before you add one. The ADR:

- picks the data-access approach and shows how it meets §7.1 to §7.4
- says what §7.4's migrations are generated from (Flyway alone runs hand-written SQL, which
  §7.4 rules out)
<!-- /slot -->
<!-- slot: 7.5 -->
Once the service has a PostgreSQL database, add `"references": ["postgres"]` to
`.standards.json`. [waiting] The sync then copies in
[`CODING_STANDARDS.postgres.md`](CODING_STANDARDS.postgres.md).

- **Use HikariCP as the pool**, set through `spring.datasource.hikari.*`. [waiting] Spring Boot picks it
  whenever it is present.

  | Setting | Value |
  | --- | --- |
  | `minimum-idle` | unset, so it equals `maximum-pool-size`: the pool has a fixed size, as HikariCP recommends, and keeps every connection warm |
  | `maximum-pool-size` | from the connection budget |
  | `connection-timeout` | a few seconds (default 30 s) |
  | `max-lifetime` | a few seconds under any limit the network path or the credentials impose |
  | `keepalive-time` | (default 2 minutes) under the time after which the network path drops an idle connection |

- **Put `@Transactional` on the service method** that owns the unit of work, never on a
  repository helper. [waiting] Make no remote call inside it.
- **Send mail and other side effects from a `@TransactionalEventListener`**, whose default phase
  is after commit. [waiting] The listener catches its own failure and records it as a status row someone
  sees or a queued retry, never only a log line.
- **With JPA, set `spring.jpa.open-in-view=false`**, so no query runs lazily while the response
  is written. [waiting] Load associations with a fetch join or `@EntityGraph`, never lazily in a loop.
- **With JPA, the statement-count test** reads Hibernate's statistics
  (`hibernate.generate_statistics`) or counts at the `DataSource`. [waiting]
<!-- /slot -->

<!-- slot: 8 -->
- **Use Bean Validation on the `*Payload` data class as the shared schema.** [waiting]
  `@Valid @RequestBody` runs it.
  - Give each constraint the `@field:` target (`@field:NotBlank`).
  - Mark a nested payload `@field:Valid`.
  - A non-null property needs no `@NotNull`.
- **Write a format as a constraint when a constraint can express it.** [waiting; judgment: design] A pattern, a size, or an
  allowed set then fails at the edge with Spring's 400.
  `spring.mvc.problemdetails.enabled: true` renders that as a `ProblemDetail`.
- **Put a rule that needs decoded content or other state in the service**, thrown as
  `VALIDATION`. [judgment: design]
- **Keep constraints lenient.** [waiting; judgment] Where a stock constraint judges the raw value (`@Email` on
  `" ada@x.com "`), write a custom one that judges the trimmed, lowercased value.
<!-- /slot -->

<!-- slot: 9 -->
`ErrorCode` is an enum of the core's codes. `AppException(code, message, cause)` extends
`RuntimeException`. [waiting] Both are in the `error` package. One advice sets every status:

```kotlin
@RestControllerAdvice
class AppExceptionHandler {
    @ExceptionHandler
    fun handle(exception: AppException): ProblemDetail =
        ProblemDetail.forStatusAndDetail(statusFor(exception.code), exception.message)
            .apply { setProperty("code", exception.code.name) }
}
```

- **Make the status mapping exhaustive.** [waiting] `statusFor` is a `when` over `ErrorCode` with no
  `else`, so a new code fails to compile until it is mapped. `VALIDATION` and `UNKNOWN` map to
  `HttpStatus.UNPROCESSABLE_CONTENT`.
- **Never throw `ResponseStatusException`.** [waiting] List it in detekt's `ForbiddenImport`.
- **Add no `@ExceptionHandler(Exception::class)`.** [waiting] Any other throw reaches Spring's default 500.
- **Hand the bearer filter's error to the advice.** [waiting] A filter runs before the dispatcher, where
  the advice does not reach. The filter passes its `AppException(ErrorCode.NOT_AUTHENTICATED)`
  to the bean injected with `@Qualifier("handlerExceptionResolver")`, by calling
  `resolveException(request, response, null, exception)`. The advice then maps it.
<!-- /slot -->

<!-- slot: 10 -->
**§10 does not apply while the service has no UI.** [note] The consuming app's §10 rules govern it.
<!-- /slot -->

<!-- slot: 11 -->
- **Test at two levels, both real:** [judgment] the service and the HTTP contract.
  - Test service rules through the service class or bean.
  - Test the HTTP contract (routes, binding, status mapping, auth) through
    `@SpringBootTest(webEnvironment = RANDOM_PORT)` and `RestTestClient`
    (`@AutoConfigureRestTestClient`), which decodes bodies with Jackson.
- **Set and send a token in Spring tests.** [waiting] One test asserts a 401 without it.
- **Mock nothing the service owns.** [waiting] Replace only a true external boundary (a third-party API, a
  native binary). Use a fake of the service's own interface from a `@TestConfiguration`.
- **Take the time from the injected `Clock`.** [waiting] Tests pass `Clock.fixed(...)`. detekt's
  `ForbiddenMethodCall` lists `java.time.Instant.now()`, `java.time.LocalDate.now()` and
  `java.lang.System.currentTimeMillis`.
- **Take the port from `PORT`.** [waiting] `server.port: ${PORT:8080}` takes the port the consuming app's
  worktree recorded. Tests use `RANDOM_PORT`.
<!-- /slot -->

<!-- slot: 11.1 -->
**The service has no `test:e2e` of its own.** [judgment] The consuming app's scenarios cover what users
observe through the service. That app's E2E test harness starts the service with
`./gradlew bootRun`. A service change users can observe is complete when the app's scenario for
it passes.
<!-- /slot -->

<!-- slot: 12 -->
- **Run Gradle through the committed wrapper.** [waiting] Call `./gradlew`, never a system `gradle`.
- **Keep every dependency and plugin version in `gradle/libs.versions.toml`.** [waiting]
<!-- /slot -->

<!-- slot: 14 -->
1. **Kotlin and Spring specifics?** No function returns a tuple ([§5.2](#52-return-values)). A
   blank token fails startup ([§6](#6-server--client-boundary)).
<!-- /slot -->
