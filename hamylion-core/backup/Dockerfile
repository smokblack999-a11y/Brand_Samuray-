FROM postgres:16
RUN apt-get update \
    && apt-get install -y --no-install-recommends age \
    && rm -rf /var/lib/apt/lists/*
COPY scripts/dr.sh /usr/local/bin/hamylion-dr
RUN chmod 0755 /usr/local/bin/hamylion-dr
ENTRYPOINT ["/usr/local/bin/hamylion-dr"]
