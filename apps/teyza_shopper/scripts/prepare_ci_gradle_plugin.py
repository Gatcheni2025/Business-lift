"""Stage the exact Gradle Kotlin DSL plugin in this CI runner's local Maven repository."""
import hashlib
import os
from pathlib import Path
from urllib.error import URLError
from urllib.request import urlopen


MARKER = 'org/gradle/kotlin/kotlin-dsl/org.gradle.kotlin.kotlin-dsl.gradle.plugin/6.5.7/org.gradle.kotlin.kotlin-dsl.gradle.plugin-6.5.7'
PLUGIN = 'org/gradle/kotlin/gradle-kotlin-dsl-plugins/6.5.7/gradle-kotlin-dsl-plugins-6.5.7'
FILES = {
    MARKER + '.pom': '2dd836cc09712cdaddfeefc680d2ea66eb43d8dc63386bd595265813497f472d',
    PLUGIN + '.pom': 'abe9f3960fa7359722a8752e61bfc496761e15d14735e4c6422079707606abbe',
    PLUGIN + '.module': '10d6bd66abb088eca5be360ff72550c96154d2676efedd74af31c450017c3909',
    PLUGIN + '.jar': 'cc8caa4101a35d0cf0433a63e8ad38911a4c848073fcc94f43ae0251f33e4daf',
}
REPOSITORIES = ('https://plugins.gradle.org/m2/', 'https://maven.aliyun.com/repository/gradle-plugin/')


def stage(root):
    for artifact, digest in FILES.items():
        target = root / artifact
        if target.is_file() and hashlib.sha256(target.read_bytes()).hexdigest() == digest:
            continue
        for base in REPOSITORIES:
            try:
                with urlopen(base + artifact, timeout=15) as response:
                    data = response.read(1_000_000)
            except (URLError, TimeoutError):
                continue
            if hashlib.sha256(data).hexdigest() == digest:
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes(data)
                break
        else:
            raise RuntimeError('Cannot obtain the verified Gradle artifact: ' + artifact)


if __name__ == '__main__':
    stage(Path(os.environ['RUNNER_TEMP']) / 'teyza-gradle-plugin')
    print('Verified the Kotlin DSL marker, plugin and module metadata.')
